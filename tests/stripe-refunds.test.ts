import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";

process.env.SQLITE_PATH = ":memory:";
process.env.STRIPE_SECRET_KEY = "sk_test_stripe_refunds";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_stripe_refunds";
delete process.env.PAYMENTS_TEST_ONLY;

const { exec, query, queryOne } = await import("../src/lib/db/client");
const { getStripe } = await import("../src/lib/stripe");
const stripeRoute = await import("../src/app/api/webhooks/stripe/route");
const { classifyPurchaseMetadata, disputeKeepsFunds, isFullRefund, resolveChargePurchase } = await import("../src/lib/stripe-refunds");
const { getSmsBalance, recordSmsUsage } = await import("../src/lib/sms-allowance");
const { EVENT_PASS, SMS_TOP_UP, TIERS } = await import("../src/lib/constants");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));

type Session = { id: string; mode: "payment" | "subscription"; metadata: Record<string, string> };
type Lookup = Parameters<typeof resolveChargePurchase>[0];

/** A stub of the two Stripe calls the resolver makes, keyed by payment intent id. */
function stubLookup(sessions: Record<string, Session>, intents: Record<string, Record<string, string>> = {}) {
  const calls: string[] = [];
  const lookup = {
    checkout: { sessions: { list: async ({ payment_intent }: { payment_intent: string }) => {
      calls.push(`sessions.list:${payment_intent}`);
      return { data: sessions[payment_intent] ? [sessions[payment_intent]] : [] };
    } } },
    paymentIntents: { retrieve: async (id: string) => {
      calls.push(`paymentIntents.retrieve:${id}`);
      return { metadata: intents[id] ?? {} };
    } },
  };
  return { lookup: lookup as unknown as Lookup, calls };
}

const EVENT_ID = "11111111-1111-4111-8111-111111111111";

test("classifyPurchaseMetadata tells Event Pass, SMS top-up and other checkouts apart", () => {
  assert.deepEqual(classifyPurchaseMetadata({ eventId: EVENT_ID, tier: "event_pass", userId: "u" }, "cs_1"), { kind: "event_pass", eventId: EVENT_ID, checkoutSessionId: "cs_1" });
  assert.deepEqual(classifyPurchaseMetadata({ eventId: EVENT_ID, kind: "sms_top_up", segments: "200" }), { kind: "sms_top_up", eventId: EVENT_ID, checkoutSessionId: null });
  assert.deepEqual(classifyPurchaseMetadata({ eventId: EVENT_ID, tier: "gold" }), { kind: "unknown" });
  assert.deepEqual(classifyPurchaseMetadata({ eventId: "not-a-uuid", tier: "event_pass" }), { kind: "unknown" });
  assert.deepEqual(classifyPurchaseMetadata({}), { kind: "unknown" });
  assert.deepEqual(classifyPurchaseMetadata(null), { kind: "unknown" });
});

test("resolveChargePurchase prefers the checkout session, then charge metadata, then the payment intent", async () => {
  const { lookup, calls } = stubLookup(
    {
      pi_top: { id: "cs_top", mode: "payment", metadata: { eventId: EVENT_ID, kind: "sms_top_up" } },
      pi_sub: { id: "cs_sub", mode: "subscription", metadata: { userId: "u", tier: "pro_annual" } },
    },
    { pi_bare: { eventId: EVENT_ID, tier: "event_pass" } },
  );
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: "pi_top", chargeMetadata: { eventId: EVENT_ID, tier: "event_pass" } }), { kind: "sms_top_up", eventId: EVENT_ID, checkoutSessionId: "cs_top" });
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: { id: "pi_sub" } }), { kind: "subscription" });
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: "pi_meta", chargeMetadata: { eventId: EVENT_ID, tier: "event_pass" } }), { kind: "event_pass", eventId: EVENT_ID, checkoutSessionId: null });
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: "pi_bare" }), { kind: "event_pass", eventId: EVENT_ID, checkoutSessionId: null });
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: "pi_invoice" }), { kind: "unknown" });
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: null, chargeMetadata: {} }), { kind: "unknown" });
  // An older-API charge that names its invoice is a subscription payment; Stripe isn't asked.
  const before = calls.length;
  assert.deepEqual(await resolveChargePurchase(lookup, { paymentIntent: "pi_top", chargeInvoice: "in_1" }), { kind: "subscription" });
  assert.equal(calls.length, before);
});

test("isFullRefund and disputeKeepsFunds", () => {
  assert.equal(isFullRefund({ amount: 2900, amount_refunded: 2900, refunded: true }), true);
  assert.equal(isFullRefund({ amount: 2900, amount_refunded: 2900, refunded: false }), true);
  assert.equal(isFullRefund({ amount: 2900, amount_refunded: 1000, refunded: false }), false);
  assert.equal(isFullRefund({ amount: 0, amount_refunded: 0, refunded: false }), false);
  assert.equal(disputeKeepsFunds("won"), true);
  assert.equal(disputeKeepsFunds("warning_closed"), true);
  assert.equal(disputeKeepsFunds("lost"), false);
});

// ----- Webhook route against an in-memory database, with the Stripe client stubbed -----

const sessionsByIntent: Record<string, Session> = {};
const client = getStripe() as unknown as Lookup;
client.checkout.sessions.list = (async ({ payment_intent }: { payment_intent: string }) => ({ data: sessionsByIntent[payment_intent] ? [sessionsByIntent[payment_intent]] : [] })) as Lookup["checkout"]["sessions"]["list"];
client.paymentIntents.retrieve = (async () => ({ metadata: {} })) as Lookup["paymentIntents"]["retrieve"];

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
let eventCounter = 0;
async function send(type: string, object: Record<string, unknown>): Promise<Response> {
  const payload = JSON.stringify({ id: `evt_refund_${++eventCounter}`, object: "event", type, livemode: false, data: { object } });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  const request = new Request("https://sealsend.test/api/webhooks/stripe", { method: "POST", body: payload, headers: { "stripe-signature": signature } });
  return (stripeRoute.POST as unknown as (request: Request) => Promise<Response>)(request);
}

/** An Event Pass event with its pass and one SMS top-up bought through the webhook. */
async function seedPaidEvent(slug: string) {
  const user = await queryOne<{ id: string }>("INSERT INTO admin_users (email, password, name) VALUES ($1, 'x', $2) RETURNING id", [`${slug}@example.com`, slug]);
  const event = await queryOne<{ id: string }>("INSERT INTO events (user_id, title, slug) VALUES ($1, $2, $2) RETURNING id", [user!.id, slug]);
  const eventId = event!.id;
  const passMeta = { eventId, tier: "event_pass", userId: user!.id };
  const topUpMeta = { eventId, userId: user!.id, kind: "sms_top_up", segments: String(SMS_TOP_UP.segments) };
  sessionsByIntent[`pi_pass_${slug}`] = { id: `cs_pass_${slug}`, mode: "payment", metadata: passMeta };
  sessionsByIntent[`pi_top_${slug}`] = { id: `cs_top_${slug}`, mode: "payment", metadata: topUpMeta };
  for (const [kind, metadata] of [["pass", passMeta], ["top", topUpMeta]] as const) {
    const response = await send("checkout.session.completed", { object: "checkout.session", id: `cs_${kind}_${slug}`, mode: "payment", payment_status: "paid", payment_intent: `pi_${kind}_${slug}`, metadata });
    assert.equal(response.status, 200);
  }
  return {
    eventId,
    passCharge: (extra: Record<string, unknown> = {}) => ({ object: "charge", id: `ch_pass_${slug}`, payment_intent: `pi_pass_${slug}`, amount: 2900, amount_refunded: 2900, refunded: true, metadata: passMeta, ...extra }),
    topUpCharge: (extra: Record<string, unknown> = {}) => ({ object: "charge", id: `ch_top_${slug}`, payment_intent: `pi_top_${slug}`, amount: 500, amount_refunded: 500, refunded: true, metadata: topUpMeta, ...extra }),
    dispute: (kind: "pass" | "top", status: string) => ({ object: "dispute", id: `dp_${kind}_${slug}`, charge: `ch_${kind}_${slug}`, payment_intent: `pi_${kind}_${slug}`, status, metadata: {} }),
  };
}

const eventRow = async (id: string) => (await queryOne<{ tier: string; max_responses: number }>("SELECT tier, max_responses FROM events WHERE id = $1", [id]))!;
const fullBalance = EVENT_PASS.smsSegmentsIncluded + SMS_TOP_UP.segments;

test("refunding an SMS top-up debits only its segments and keeps the Event Pass", async () => {
  const paid = await seedPaidEvent("refund-top-up");
  assert.equal(await getSmsBalance(paid.eventId), fullBalance);

  assert.equal((await send("charge.refunded", paid.topUpCharge())).status, 200);
  assert.equal((await eventRow(paid.eventId)).tier, "event_pass");
  assert.equal(await getSmsBalance(paid.eventId), EVENT_PASS.smsSegmentsIncluded);

  // A second refund event for the same charge (Stripe resends, or another refund object) debits nothing more.
  await send("charge.refunded", paid.topUpCharge());
  assert.equal(await getSmsBalance(paid.eventId), EVENT_PASS.smsSegmentsIncluded);
});

test("a partial refund changes nothing", async () => {
  const paid = await seedPaidEvent("partial-refund");
  assert.equal((await send("charge.refunded", paid.passCharge({ amount_refunded: 1000, refunded: false }))).status, 200);
  assert.equal((await eventRow(paid.eventId)).tier, "event_pass");
  assert.equal(await getSmsBalance(paid.eventId), fullBalance);
});

test("a full Event Pass refund drops the event to free and debits at most the pass's segments", async () => {
  const paid = await seedPaidEvent("refund-pass");
  await send("charge.refunded", paid.passCharge());
  assert.deepEqual({ ...(await eventRow(paid.eventId)) }, { tier: "free", max_responses: TIERS.free.maxResponses });
  assert.equal(await getSmsBalance(paid.eventId), SMS_TOP_UP.segments);

  // With most segments already sent, the debit stops at zero instead of going negative.
  const used = await seedPaidEvent("refund-pass-used");
  await recordSmsUsage(used.eventId, fullBalance - 50, "sms:used");
  await send("charge.refunded", used.passCharge());
  assert.equal(await getSmsBalance(used.eventId), 0);
});

test("disputes revoke on creation and restore when won", async () => {
  const paid = await seedPaidEvent("dispute-won");
  assert.equal((await send("charge.dispute.created", paid.dispute("pass", "needs_response"))).status, 200);
  assert.equal((await eventRow(paid.eventId)).tier, "free");
  assert.equal(await getSmsBalance(paid.eventId), SMS_TOP_UP.segments);

  assert.equal((await send("charge.dispute.closed", paid.dispute("pass", "won"))).status, 200);
  assert.deepEqual({ ...(await eventRow(paid.eventId)) }, { tier: "event_pass", max_responses: TIERS.event_pass.maxResponses });
  assert.equal(await getSmsBalance(paid.eventId), fullBalance);
  // Replaying the close restores nothing twice.
  await send("charge.dispute.closed", paid.dispute("pass", "won"));
  assert.equal(await getSmsBalance(paid.eventId), fullBalance);

  const topUp = await seedPaidEvent("dispute-top-up");
  await send("charge.dispute.created", topUp.dispute("top", "needs_response"));
  assert.equal((await eventRow(topUp.eventId)).tier, "event_pass");
  assert.equal(await getSmsBalance(topUp.eventId), EVENT_PASS.smsSegmentsIncluded);
  await send("charge.dispute.closed", topUp.dispute("top", "won"));
  assert.equal(await getSmsBalance(topUp.eventId), fullBalance);
});

test("a lost dispute keeps the revoke, and a won dispute with no revoke changes nothing", async () => {
  const lost = await seedPaidEvent("dispute-lost");
  await send("charge.dispute.created", lost.dispute("pass", "needs_response"));
  await send("charge.dispute.closed", lost.dispute("pass", "lost"));
  assert.equal((await eventRow(lost.eventId)).tier, "free");
  assert.equal(await getSmsBalance(lost.eventId), SMS_TOP_UP.segments);

  const untouched = await seedPaidEvent("dispute-won-no-revoke");
  await send("charge.dispute.closed", untouched.dispute("pass", "won"));
  assert.equal((await eventRow(untouched.eventId)).tier, "event_pass");
  assert.equal(await getSmsBalance(untouched.eventId), fullBalance);
});

test("refunds and disputes on subscription invoices change nothing locally", async () => {
  const user = await queryOne<{ id: string }>("INSERT INTO admin_users (email, password, name) VALUES ('pro-refund@example.com', 'x', 'pro') RETURNING id");
  await query(
    "INSERT INTO user_subscriptions (user_id, stripe_customer_id, stripe_subscription_id, tier, status) VALUES ($1, 'cus_pro', 'sub_pro', 'pro_annual', 'active')",
    [user!.id],
  );
  const subscriptionCharge = { object: "charge", id: "ch_pro", payment_intent: "pi_pro_invoice", amount: 4900, amount_refunded: 4900, refunded: true, metadata: {} };
  assert.equal((await send("charge.refunded", subscriptionCharge)).status, 200);
  assert.equal((await send("charge.refunded", { ...subscriptionCharge, id: "ch_pro_old", invoice: "in_pro" })).status, 200);
  assert.equal((await send("charge.dispute.created", { object: "dispute", id: "dp_pro", charge: "ch_pro", payment_intent: "pi_pro_invoice", status: "needs_response", metadata: {} })).status, 200);
  const row = await queryOne<{ tier: string; status: string }>("SELECT tier, status FROM user_subscriptions WHERE user_id = $1", [user!.id]);
  assert.deepEqual({ ...row }, { tier: "pro_annual", status: "active" });
});
