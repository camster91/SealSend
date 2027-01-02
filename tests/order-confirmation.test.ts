import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Stripe from "stripe";

process.env.SQLITE_PATH = ":memory:";
process.env.STRIPE_SECRET_KEY = "sk_test_order_confirmation";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_order_confirmation";
process.env.NEXT_PUBLIC_SITE_URL = "https://sealsend.test";
process.env.MAILGUN_API_KEY = "mailgun-test-key";
process.env.MAILGUN_DOMAIN = "mg.sealsend.test";
process.env.FROM_EMAIL = "SealSend <hello@sealsend.test>";
process.env.COMMUNICATIONS_TEST_ONLY = "false";
delete process.env.PAYMENTS_TEST_ONLY;

const { exec, query, queryOne } = await import("../src/lib/db/client");
const { POST } = await import("../src/app/api/webhooks/stripe/route");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));

// Only the Mailgun HTTP call is replaced; everything before it is the real code.
const realFetch = globalThis.fetch;
let mailgunStatus = 200;
let sent: FormData[] = [];
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  sent.push(init.body as FormData);
  return Response.json({ id: "<order@mg.sealsend.test>", message: "Queued" }, { status: mailgunStatus });
}) as unknown as typeof fetch;
test.after(() => { globalThis.fetch = realFetch; });
test.beforeEach(() => { sent = []; mailgunStatus = 200; });

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);
let nextId = 0;

async function completeCheckout(session: Record<string, unknown>, eventId = `evt_order_${++nextId}`): Promise<Response> {
  const payload = JSON.stringify({
    id: eventId, object: "event", type: "checkout.session.completed", livemode: false,
    data: { object: { object: "checkout.session", id: `cs_${eventId}`, mode: "payment", payment_status: "paid", currency: "usd", amount_total: 1200, ...session } },
  });
  const signature = stripe.webhooks.generateTestHeaderString({ payload, secret: process.env.STRIPE_WEBHOOK_SECRET! });
  return POST(new Request("https://sealsend.test/api/webhooks/stripe", {
    method: "POST", body: payload, headers: { "stripe-signature": signature },
  }) as never);
}

async function seedHost(email: string): Promise<string> {
  return (await queryOne<{ id: string }>("INSERT INTO admin_users (email, password) VALUES ($1, 'x') RETURNING id", [email]))!.id;
}

async function seedEvent(userId: string, title: string): Promise<string> {
  const row = await queryOne<{ id: string }>("INSERT INTO events (user_id, title, slug) VALUES ($1, $2, $3) RETURNING id", [userId, title, `order-${++nextId}`]);
  return row!.id;
}

const tierOf = async (eventId: string) => (await query<{ tier: string }>("SELECT tier FROM events WHERE id = $1", [eventId]))[0].tier;

test("an Event Pass buyer is emailed what they bought, the amount and the refund terms", async () => {
  const userId = await seedHost("buyer@example.com");
  const eventId = await seedEvent(userId, "Summer Party");

  await completeCheckout({ metadata: { eventId, tier: "event_pass", userId }, customer_details: { email: "typed-at-stripe@example.com" } });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].get("to"), "buyer@example.com");
  assert.equal(sent[0].get("subject"), "Your SealSend order: Event Pass for Summer Party");
  for (const part of [String(sent[0].get("html")), String(sent[0].get("text"))]) {
    assert.match(part, /Event Pass for Summer Party/);
    assert.match(part, /\$12\.00 USD/);
    assert.match(part, /within 14 days of buying it, as long as no invitations have been sent/);
    assert.match(part, /support@sealsend\.app/);
    assert.ok(part.includes(`https://sealsend.test/events/${eventId}`));
    assert.ok(part.includes("https://sealsend.test/refunds"));
  }
});

test("a replayed Stripe event doesn't send the email twice", async () => {
  const userId = await seedHost("replay@example.com");
  const eventId = await seedEvent(userId, "Replay");
  const session = { metadata: { eventId, tier: "event_pass", userId } };

  await completeCheckout(session, "evt_replayed");
  await completeCheckout(session, "evt_replayed");

  assert.equal(sent.length, 1);
});

test("an unpaid checkout sends nothing", async () => {
  const userId = await seedHost("unpaid@example.com");
  const eventId = await seedEvent(userId, "Unpaid");

  await completeCheckout({ payment_status: "unpaid", metadata: { eventId, tier: "event_pass", userId } });

  assert.equal(sent.length, 0);
});

test("a failed email never undoes the purchase", async (t) => {
  t.mock.method(console, "error", () => {});
  mailgunStatus = 500;
  const userId = await seedHost("mail-down@example.com");
  const eventId = await seedEvent(userId, "Mail down");

  const response = await completeCheckout({ metadata: { eventId, tier: "event_pass", userId } });

  assert.equal(sent.length, 1);
  assert.equal(response.status, 200);
  assert.equal(await tierOf(eventId), "event_pass");
});

test("a phone-only account is emailed at the address typed at checkout", async () => {
  const userId = await seedHost("15550001111@users.sealsend.local");
  const eventId = await seedEvent(userId, "Phone host");

  await completeCheckout({ metadata: { eventId, tier: "event_pass", userId }, customer_details: { email: "phone-buyer@example.com" } });

  assert.equal(sent[0].get("to"), "phone-buyer@example.com");
});

test("a Pro buyer is told it renews yearly, how to cancel and when refunds apply", async () => {
  const userId = await seedHost("pro@example.com");

  await completeCheckout({
    mode: "subscription", amount_total: 12499, customer: "cus_order", subscription: "sub_order",
    metadata: { userId, tier: "pro_annual", billing: "yearly" },
  });

  assert.equal(sent[0].get("subject"), "Your SealSend order: SealSend Pro, one year");
  const text = String(sent[0].get("text"));
  assert.match(text, /\$124\.99 USD/);
  assert.match(text, /renews automatically at the end of each year/);
  assert.match(text, /cancel at any time in Settings > Manage billing/);
  assert.match(text, /within 14 days of your first Pro purchase/);
});

test("an SMS top-up buyer is emailed the top-up's own refund terms", async () => {
  const userId = await seedHost("texts@example.com");
  const eventId = await seedEvent(userId, "Text party");

  await completeCheckout({ amount_total: 500, metadata: { eventId, userId, kind: "sms_top_up", segments: "200" } });

  const text = String(sent[0].get("text"));
  assert.match(text, /200 SMS segments for Text party/);
  assert.match(text, /\$5\.00 USD/);
  assert.match(text, /An unused SMS top-up can be refunded within 14 days/);
});

test("tax that Stripe collected is shown with the total", async () => {
  const userId = await seedHost("tax@example.com");
  const eventId = await seedEvent(userId, "Taxed");

  await completeCheckout({ amount_total: 1356, total_details: { amount_tax: 156 }, metadata: { eventId, tier: "event_pass", userId } });

  assert.match(String(sent[0].get("text")), /\$13\.56 USD, including \$1\.56 tax/);
});

test("an event title can't put HTML or a line break into the email", async () => {
  const userId = await seedHost("title@example.com");
  const eventId = await seedEvent(userId, "Tom &\n<b>Jo</b>");

  await completeCheckout({ metadata: { eventId, tier: "event_pass", userId } });

  assert.equal(sent[0].get("subject"), "Your SealSend order: Event Pass for Tom & <b>Jo</b>");
  assert.match(String(sent[0].get("html")), /Tom &amp; &lt;b&gt;Jo&lt;\/b&gt;/);
});
