import { NextRequest, NextResponse } from "next/server";
import { batch, query } from "@/lib/db/client";
import { SQL_NOW } from "@/lib/db/sqlite-dialect";
import { TIERS } from "@/lib/constants";
import { getStripe } from "@/lib/stripe";
import type Stripe from "stripe";
import { recordActivationEventSafely } from "@/lib/analytics/activation-events";
import {
  invoiceSubscriptionId,
  isOrganizerPlan,
  organizationPlanForSubscription,
  organizerPlanFromSubscription,
  subscriptionPeriodEnd,
  toStoredSubscriptionStatus,
  type StoredSubscriptionStatus,
} from "@/lib/billing";
import type { OrganizerPlan } from "@/lib/constants";
import { EVENT_PASS, ORGANIZER_PLANS, SMS_TOP_UP } from "@/lib/constants";
import { sendOrderConfirmation } from "@/lib/order-confirmation";
import { grantSmsSegments, smsRestoreStatement, smsRevokeStatement, smsTopUpCredit } from "@/lib/sms-allowance";
import {
  disputeKeepsFunds,
  isFullRefund,
  resolveChargePurchase,
  restoreReference,
  revokeReference,
  type ChargePurchase,
} from "@/lib/stripe-refunds";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Map legacy tier names to unified names
const TIER_ALIAS: Record<string, string> = {
  standard: "silver",
  premium: "gold",
};

async function handleSmsTopUpCheckout(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return;
  const { eventId, userId } = session.metadata || {};
  if (!eventId || !UUID_PATTERN.test(eventId)) return;
  // The granted amount comes from server constants, never from metadata.
  await grantSmsSegments(eventId, SMS_TOP_UP.segments, "sms_top_up", `stripe:${session.id}`);
  await recordActivationEventSafely({ name: "checkout_completed", userId, eventId, metadata: { plan: "sms_top_up" } });
  await sendOrderConfirmation("sms_top_up", session, { userId, eventId });
}

async function handleEventCheckout(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return;
  if (session.metadata?.kind === "sms_top_up") return handleSmsTopUpCheckout(session);
  const { eventId, tier } = session.metadata || {};

  if (!eventId || !tier) return;

  // Validate eventId is a UUID to prevent injection
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(eventId)) return;

  // Resolve legacy names (standard -> silver, premium -> gold)
  const resolvedTier = TIER_ALIAS[tier] || tier;
  const tierKey = resolvedTier as keyof typeof TIERS;

  if (!(tierKey in TIERS)) return;

  const maxResponses = TIERS[tierKey].maxResponses;

  await query(
    'UPDATE events SET tier = $1, max_responses = $2, payment_id = $3 WHERE id = $4',
    [tierKey, maxResponses, session.id, eventId]
  );
  if (tierKey === "event_pass") {
    await grantSmsSegments(eventId, EVENT_PASS.smsSegmentsIncluded, "event_pass", `stripe:${session.id}`);
  }
  const userId = session.metadata?.userId;
  await recordActivationEventSafely({ name: "checkout_completed", userId, eventId, metadata: { plan: tier } });
  // Older one-time tiers are no longer sold and have no refund terms to quote.
  if (tierKey === "event_pass") await sendOrderConfirmation("event_pass", session, { userId, eventId });
}

const VALID_SUBSCRIPTION_TIERS = ["pro_annual"];

async function handleSubscriptionCheckout(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return;
  const { userId, tier, billing } = session.metadata || {};
  if (!userId || !tier) return;

  // Validate userId is a UUID and tier is a known subscription tier
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(userId)) return;
  if (!VALID_SUBSCRIPTION_TIERS.includes(tier)) return;

  const stripeCustomerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id ?? null;
  const stripeSubscriptionId =
    typeof session.subscription === "string"
      ? session.subscription
      : (session.subscription as Stripe.Subscription | null)?.id ?? null;

  await query(
    `INSERT INTO user_subscriptions (user_id, stripe_customer_id, stripe_subscription_id, tier, billing_cycle, status, updated_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (stripe_subscription_id) DO UPDATE SET
       user_id = EXCLUDED.user_id,
       stripe_customer_id = EXCLUDED.stripe_customer_id,
       tier = EXCLUDED.tier,
       billing_cycle = EXCLUDED.billing_cycle,
       status = EXCLUDED.status,
       updated_at = EXCLUDED.updated_at
     WHERE user_subscriptions.status <> 'canceled'`,
    [userId, stripeCustomerId, stripeSubscriptionId, tier, billing ?? null, "active", new Date().toISOString()]
  );
  await recordActivationEventSafely({ name: "checkout_completed", userId, metadata: { plan: tier } });
  await sendOrderConfirmation("pro_annual", session, { userId });
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * Stores the workspace subscription and applies the matching organizations.plan in one batch.
 * A workspace holds one subscription at a time: an event for a different subscription only replaces
 * the stored one after that was cancelled, so a late event for an old subscription can't overwrite
 * the plan the workspace pays for now. After the upsert the stored subscription is this one exactly
 * when the upsert wrote it, so the plan only changes in that case.
 */
async function syncOrganizationSubscription(input: {
  organizationId: string;
  plan: OrganizerPlan;
  status: StoredSubscriptionStatus;
  stripeSubscriptionId: string;
  stripeCustomerId: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}) {
  await batch([
    {
      text: `INSERT INTO organization_subscriptions (organization_id, stripe_customer_id, stripe_subscription_id, plan, status, current_period_end, cancel_at_period_end, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, ${SQL_NOW})
       ON CONFLICT (organization_id) DO UPDATE SET
         stripe_customer_id = COALESCE(EXCLUDED.stripe_customer_id, organization_subscriptions.stripe_customer_id),
         stripe_subscription_id = EXCLUDED.stripe_subscription_id,
         plan = EXCLUDED.plan,
         status = EXCLUDED.status,
         current_period_end = COALESCE(EXCLUDED.current_period_end, organization_subscriptions.current_period_end),
         cancel_at_period_end = EXCLUDED.cancel_at_period_end,
         updated_at = ${SQL_NOW}
        WHERE (organization_subscriptions.stripe_subscription_id = EXCLUDED.stripe_subscription_id
                AND organization_subscriptions.status <> 'canceled')
           OR (organization_subscriptions.stripe_subscription_id <> EXCLUDED.stripe_subscription_id
                AND organization_subscriptions.status = 'canceled')`,
      params: [input.organizationId, input.stripeCustomerId, input.stripeSubscriptionId, input.plan, input.status, input.currentPeriodEnd ? new Date(input.currentPeriodEnd) : null, input.cancelAtPeriodEnd],
    },
    {
      text: `UPDATE organizations SET plan = $1, updated_at = ${SQL_NOW}
       WHERE id = $2 AND is_personal = 0
         AND EXISTS (SELECT 1 FROM organization_subscriptions WHERE organization_id = $2 AND stripe_subscription_id = $3 AND status = $4)`,
      params: [organizationPlanForSubscription(input.plan, input.status), input.organizationId, input.stripeSubscriptionId, input.status],
    },
  ]);
}

async function handleOrganizerCheckout(session: Stripe.Checkout.Session) {
  if (session.payment_status !== "paid" && session.payment_status !== "no_payment_required") return;
  const { organizationId, plan, userId } = session.metadata || {};
  if (!organizationId || !UUID_PATTERN.test(organizationId) || !isOrganizerPlan(plan)) return;
  const stripeSubscriptionId = idOf(session.subscription as string | Stripe.Subscription | null);
  if (!stripeSubscriptionId) return;

  await syncOrganizationSubscription({
    organizationId,
    plan,
    status: "active",
    stripeSubscriptionId,
    stripeCustomerId: idOf(session.customer as string | Stripe.Customer | Stripe.DeletedCustomer | null),
    currentPeriodEnd: null,
    cancelAtPeriodEnd: false,
  });
  await recordActivationEventSafely({ name: "checkout_completed", userId, metadata: { plan: `organizer_${plan}` } });
}

async function handleOrganizerSubscriptionChange(subscription: Stripe.Subscription, deleted: boolean) {
  const { organizationId } = subscription.metadata || {};
  if (!organizationId || !UUID_PATTERN.test(organizationId)) return;
  // The billed price decides the plan, so upgrades and downgrades apply even if metadata is stale.
  const plan = organizerPlanFromSubscription(subscription);
  if (!plan) return;

  await syncOrganizationSubscription({
    organizationId,
    plan,
    status: deleted ? "canceled" : toStoredSubscriptionStatus(subscription.status),
    stripeSubscriptionId: subscription.id,
    stripeCustomerId: idOf(subscription.customer as string | Stripe.Customer | Stripe.DeletedCustomer | null),
    currentPeriodEnd: subscriptionPeriodEnd(subscription),
    cancelAtPeriodEnd: !deleted && Boolean(subscription.cancel_at_period_end || subscription.cancel_at),
  });
}

/** Invoice outcomes for workspace subscriptions; a no-op for subscriptions that aren't organizer plans. */
async function handleOrganizerInvoice(subscriptionId: string, status: "active" | "past_due") {
  // The new workspace plan depends on the stored plan; the CASE reads it inside the same batch.
  const plans = Object.keys(ORGANIZER_PLANS) as OrganizerPlan[];
  const planCase = plans.map((_, index) => `WHEN $${index + 3} THEN $${index + 3 + plans.length}`).join(" ");
  await batch([
    {
      text: `UPDATE organization_subscriptions SET status = $1, updated_at = ${SQL_NOW}
        WHERE stripe_subscription_id = $2 AND status <> 'canceled'`,
      params: [status, subscriptionId],
    },
    {
      text: `UPDATE organizations SET updated_at = ${SQL_NOW},
          plan = CASE (SELECT plan FROM organization_subscriptions WHERE organization_id = organizations.id) ${planCase} END
        WHERE is_personal = 0
          AND id = (SELECT organization_id FROM organization_subscriptions WHERE stripe_subscription_id = $2 AND status = $1)`,
      params: [status, subscriptionId, ...plans, ...plans.map((plan) => organizationPlanForSubscription(plan, status))],
    },
  ]);
}

async function handleSubscriptionUpdated(
  subscription: Stripe.Subscription
) {
  // Determine tier from price metadata or current DB record
  let tier: string | undefined;

  // Try to find tier from subscription metadata
  if (subscription.metadata?.tier) {
    tier = subscription.metadata.tier;
  }

  const status = toStoredSubscriptionStatus(subscription.status);
  const currentPeriodEnd = subscriptionPeriodEnd(subscription);
  const updatedAt = new Date().toISOString();

  if (tier && VALID_SUBSCRIPTION_TIERS.includes(tier)) {
    await query(
      `UPDATE user_subscriptions SET status = $1, current_period_end = $2, updated_at = $3, tier = $4, stripe_subscription_id = $5
       WHERE stripe_subscription_id = $5 AND status <> 'canceled'`,
      [status, currentPeriodEnd, updatedAt, tier, subscription.id]
    );
  } else {
    await query(
      `UPDATE user_subscriptions SET status = $1, current_period_end = $2, updated_at = $3, stripe_subscription_id = $4
       WHERE stripe_subscription_id = $4 AND status <> 'canceled'`,
      [status, currentPeriodEnd, updatedAt, subscription.id]
    );
  }
}

async function handleSubscriptionDeleted(
  subscription: Stripe.Subscription
) {
  await query(
    `UPDATE user_subscriptions SET tier = $1, status = $2, updated_at = $3
     WHERE stripe_subscription_id = $4`,
    ["free", "canceled", new Date().toISOString(), subscription.id]
  );
}

async function handlePaymentFailed(invoice: Stripe.Invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice);

  if (!subscriptionId) return;

  await query(
    `UPDATE user_subscriptions SET status = $1, updated_at = $2
     WHERE stripe_subscription_id = $3 AND status <> 'canceled'`,
    ["past_due", new Date().toISOString(), subscriptionId]
  );
  await handleOrganizerInvoice(subscriptionId, "past_due");
}

/**
 * Undoes a fully refunded or disputed one-time purchase. Event Pass: the event drops to free
 * and loses up to the pass's included SMS segments. SMS top-up: only that top-up's segments
 * are debited; the event tier is untouched. Subscription invoices are left to the
 * customer.subscription.* events Stripe sends next. Every ledger write is idempotent per charge.
 */
async function handleChargeRevoked(chargeId: string, purchase: ChargePurchase, reason: "refund" | "dispute") {
  if (purchase.kind === "subscription" || purchase.kind === "unknown") {
    console.info(`[Stripe Webhook] ${reason} on charge ${chargeId}: ${purchase.kind} purchase, nothing changed locally`);
    return;
  }
  const reference = revokeReference(reason, chargeId);

  if (purchase.kind === "sms_top_up") {
    const credited = purchase.checkoutSessionId ? await smsTopUpCredit(purchase.checkoutSessionId) : SMS_TOP_UP.segments;
    if (!credited) {
      console.info(`[Stripe Webhook] ${reason} on charge ${chargeId}: SMS top-up was never credited, nothing to debit`);
      return;
    }
    await batch([smsRevokeStatement(purchase.eventId, credited, "sms_top_up", reference)]);
    return;
  }

  await batch([
    {
      text: `UPDATE events SET tier = 'free', max_responses = $1, updated_at = ${SQL_NOW}
              WHERE id = $2 AND tier = 'event_pass'`,
      params: [TIERS.free.maxResponses, purchase.eventId],
    },
    smsRevokeStatement(purchase.eventId, EVENT_PASS.smsSegmentsIncluded, "event_pass", reference),
  ]);
}

/**
 * A dispute closed in SealSend's favour (won, or an inquiry closed without a chargeback)
 * gives back what charge.dispute.created revoked: the segments that revoke row debited and,
 * for an Event Pass, the tier, but only while the event still points at that checkout.
 */
async function handleChargeRestored(chargeId: string, purchase: ChargePurchase) {
  if (purchase.kind === "subscription" || purchase.kind === "unknown") {
    console.info(`[Stripe Webhook] dispute closed on charge ${chargeId}: ${purchase.kind} purchase, nothing changed locally`);
    return;
  }
  const statements = [smsRestoreStatement(purchase.eventId, revokeReference("dispute", chargeId), restoreReference(chargeId))];
  if (purchase.kind === "event_pass") {
    if (purchase.checkoutSessionId) {
      statements.unshift({
        text: `UPDATE events SET tier = 'event_pass', max_responses = $1, updated_at = ${SQL_NOW}
                WHERE id = $2 AND tier = 'free' AND payment_id = $3`,
        params: [TIERS.event_pass.maxResponses, purchase.eventId, purchase.checkoutSessionId],
      });
    } else {
      console.warn(`[Stripe Webhook] dispute won on charge ${chargeId}: checkout session not found, Event Pass tier not restored`);
    }
  }
  await batch(statements);
}

async function handlePaymentSucceeded(invoice: Stripe.Invoice) {
  const subscriptionId = invoiceSubscriptionId(invoice);

  if (!subscriptionId) return;

  await query(
    `UPDATE user_subscriptions SET status = $1, updated_at = $2
     WHERE stripe_subscription_id = $3 AND status <> 'canceled'`,
    ["active", new Date().toISOString(), subscriptionId]
  );
  await handleOrganizerInvoice(subscriptionId, "active");
}

export async function POST(request: NextRequest) {
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!webhookSecret) {
    return NextResponse.json(
      { error: "Webhook secret not configured" },
      { status: 500 }
    );
  }

  let event: Stripe.Event;

  try {
    event = await getStripe().webhooks.constructEventAsync(body, signature, webhookSecret);
  } catch {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  // Test-only payments must never grant access from a live-mode event.
  if (process.env.PAYMENTS_TEST_ONLY === "true" && event.livemode) {
    return NextResponse.json({ received: true, ignored: "livemode" });
  }

  const receipt = await query<{ event_id: string }>(
    `INSERT INTO webhook_receipts (provider, event_id)
     VALUES ('stripe', $1)
     ON CONFLICT DO NOTHING
     RETURNING event_id`,
    [event.id]
  );
  if (!receipt[0]) return NextResponse.json({ received: true, duplicate: true });

  try {
    switch (event.type) {
      case "checkout.session.completed":
      case "checkout.session.async_payment_succeeded": {
        const session = event.data.object as Stripe.Checkout.Session;
        if (session.mode === "subscription" && session.metadata?.kind === "organizer_plan") {
          await handleOrganizerCheckout(session);
        } else if (session.mode === "subscription") {
          await handleSubscriptionCheckout(session);
        } else {
          await handleEventCheckout(session);
        }
        break;
      }
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        if (subscription.metadata?.kind === "organizer_plan") await handleOrganizerSubscriptionChange(subscription, false);
        else await handleSubscriptionUpdated(subscription);
        break;
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        if (subscription.metadata?.kind === "organizer_plan") await handleOrganizerSubscriptionChange(subscription, true);
        else await handleSubscriptionDeleted(subscription);
        break;
      }
      case "invoice.payment_failed": {
        await handlePaymentFailed(event.data.object as Stripe.Invoice);
        break;
      }
      case "invoice.paid": {
        await handlePaymentSucceeded(event.data.object as Stripe.Invoice);
        break;
      }
      case "charge.refunded": {
        const charge = event.data.object as Stripe.Charge;
        if (!isFullRefund(charge)) {
          // Partial refunds (e.g. a goodwill credit) keep the purchase; only a full refund revokes it.
          console.info(`[Stripe Webhook] partial refund on charge ${charge.id} (${charge.amount_refunded}/${charge.amount}), nothing changed`);
          break;
        }
        const purchase = await resolveChargePurchase(getStripe(), {
          paymentIntent: charge.payment_intent as string | Stripe.PaymentIntent | null,
          chargeMetadata: charge.metadata,
          chargeInvoice: (charge as { invoice?: string | { id: string } | null }).invoice,
        });
        await handleChargeRevoked(charge.id, purchase, "refund");
        break;
      }
      case "charge.dispute.created":
      case "charge.dispute.closed": {
        const dispute = event.data.object as Stripe.Dispute;
        const chargeId = idOf(dispute.charge as string | Stripe.Charge | null) ?? dispute.id;
        if (event.type === "charge.dispute.closed" && !disputeKeepsFunds(dispute.status)) {
          // A lost dispute keeps what charge.dispute.created already revoked.
          console.info(`[Stripe Webhook] dispute on charge ${chargeId} closed as ${dispute.status}, nothing changed`);
          break;
        }
        const charge = typeof dispute.charge === "object" && dispute.charge ? dispute.charge : null;
        const purchase = await resolveChargePurchase(getStripe(), {
          paymentIntent: (dispute.payment_intent ?? charge?.payment_intent) as string | Stripe.PaymentIntent | null,
          chargeMetadata: charge?.metadata,
        });
        if (event.type === "charge.dispute.created") await handleChargeRevoked(chargeId, purchase, "dispute");
        else await handleChargeRestored(chargeId, purchase);
        break;
      }
    }
  } catch (error) {
    // Release the receipt so Stripe can retry a transient database/runtime failure.
    await query("DELETE FROM webhook_receipts WHERE provider = 'stripe' AND event_id = $1", [event.id]);
    throw error;
  }

  return NextResponse.json({ received: true });
}
