import type Stripe from "stripe";

/**
 * Refunds and disputes arrive as charge/dispute webhooks, which don't say what was bought.
 * This works out which SealSend purchase a charge paid for, so the webhook can undo just that:
 *
 * - event_pass: revoke the pass and its included SMS segments.
 * - sms_top_up: debit only that top-up's segments; the event tier stays as it is.
 * - subscription: an annual Pro or workspace invoice. Stripe follows up with
 *   customer.subscription.updated/deleted, which change access, so nothing is done here.
 * - unknown: not a SealSend checkout (or one we can't place); only logged.
 */
export type ChargePurchase =
  | { kind: "event_pass"; eventId: string; checkoutSessionId: string | null }
  | { kind: "sms_top_up"; eventId: string; checkoutSessionId: string | null }
  | { kind: "subscription" }
  | { kind: "unknown" };

/** The two Stripe calls the resolver needs, so tests can stub them. */
export type StripeChargeLookup = {
  checkout: {
    sessions: {
      list(params: { payment_intent: string; limit: number }): Promise<{ data: Array<Pick<Stripe.Checkout.Session, "id" | "mode" | "metadata">> }>;
    };
  };
  paymentIntents: {
    retrieve(id: string): Promise<Pick<Stripe.PaymentIntent, "metadata">>;
  };
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Metadata = Record<string, string> | null | undefined;

/**
 * Classifies checkout metadata. Both event checkouts copy their metadata onto the payment
 * intent (payment_intent_data.metadata), and Stripe copies that onto the charge.
 */
export function classifyPurchaseMetadata(metadata: Metadata, checkoutSessionId: string | null = null): ChargePurchase {
  const eventId = metadata?.eventId;
  if (!eventId || !UUID_PATTERN.test(eventId)) return { kind: "unknown" };
  if (metadata?.kind === "sms_top_up") return { kind: "sms_top_up", eventId, checkoutSessionId };
  // Only the Event Pass is sold; legacy one-time tiers are never revoked automatically.
  if (metadata?.tier === "event_pass") return { kind: "event_pass", eventId, checkoutSessionId };
  return { kind: "unknown" };
}

function idOf(value: string | { id: string } | null | undefined): string | null {
  if (!value) return null;
  return typeof value === "string" ? value : value.id;
}

/**
 * Resolves the purchase behind a charge or dispute.
 * Order: the checkout session for the payment intent (gives the session id the ledger and
 * events.payment_id use), then metadata already on the charge, then the payment intent's metadata.
 */
export async function resolveChargePurchase(
  stripe: StripeChargeLookup,
  input: {
    paymentIntent: string | { id: string } | null | undefined;
    chargeMetadata?: Metadata;
    /** Older API versions put the invoice on the charge; set means a subscription invoice. */
    chargeInvoice?: string | { id: string } | null;
  },
): Promise<ChargePurchase> {
  if (idOf(input.chargeInvoice)) return { kind: "subscription" };
  const paymentIntentId = idOf(input.paymentIntent);

  if (paymentIntentId) {
    const session = (await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 })).data[0];
    if (session) {
      if (session.mode === "subscription") return { kind: "subscription" };
      const fromSession = classifyPurchaseMetadata(session.metadata, session.id);
      if (fromSession.kind !== "unknown") return fromSession;
    }
  }

  const fromCharge = classifyPurchaseMetadata(input.chargeMetadata);
  if (fromCharge.kind !== "unknown" || !paymentIntentId) return fromCharge;

  const paymentIntent = await stripe.paymentIntents.retrieve(paymentIntentId);
  return classifyPurchaseMetadata(paymentIntent.metadata);
}

/**
 * Only a full refund revokes anything. A partial refund (a goodwill credit, say) leaves the
 * purchase in place; the webhook only logs it.
 */
export function isFullRefund(charge: Pick<Stripe.Charge, "amount" | "amount_refunded" | "refunded">): boolean {
  if (charge.refunded) return true;
  return charge.amount > 0 && charge.amount_refunded >= charge.amount;
}

/** Dispute outcomes where the merchant keeps the money, so a revoked purchase is given back. */
export function disputeKeepsFunds(status: Stripe.Dispute.Status): boolean {
  return status === "won" || status === "warning_closed";
}

/** Ledger references, one per charge, so retries and replays can't revoke or restore twice. */
export function revokeReference(reason: "refund" | "dispute", chargeId: string): string {
  return `stripe:revoke:${reason}:${chargeId}`;
}

export function restoreReference(chargeId: string): string {
  return `stripe:restore:dispute:${chargeId}`;
}
