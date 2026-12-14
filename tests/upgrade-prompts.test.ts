import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  eventLimitError,
  guestLimitError,
  hasUpgrade,
  parsePlanIntent,
  readLimitError,
  withPlanIntent,
} from "../src/lib/upgrade-offers";
import {
  describeCheckoutError,
  isSafeCheckoutUrl,
  startEventPassCheckout,
  startProCheckout,
} from "../src/lib/checkout-client";
import { describeBulkResult } from "../src/lib/event-builder/guests";
import { getEffectiveEventLimits } from "../src/lib/entitlements";

const read = (path: string) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("event limit errors carry a machine code and offer Pro only to free accounts", () => {
  const free = eventLimitError("free");
  assert.equal(free.code, "event_limit");
  assert.match(free.error, /one active event/);
  assert.deepEqual(free.upgrade, { eventPass: false, pro: true });
  assert.deepEqual(eventLimitError("beta").upgrade, { eventPass: false, pro: false });
  assert.deepEqual(eventLimitError("pro_annual").upgrade, { eventPass: false, pro: false });
});

test("guest limit errors offer Event Pass only when it raises this event's capacity", () => {
  const free = guestLimitError("free", "free", 50);
  assert.equal(free.code, "guest_limit");
  assert.equal(free.limit, 50);
  assert.equal(free.error, "This event is limited to 50 guests.");
  assert.deepEqual(free.upgrade, { eventPass: true, pro: true });
  // Already on the pass (or a bigger legacy tier): only Pro lifts the limit.
  assert.deepEqual(guestLimitError("free", "event_pass", 250).upgrade, { eventPass: false, pro: true });
  assert.deepEqual(guestLimitError("free", "diamond", 750).upgrade, { eventPass: false, pro: true });
  // Beta and Pro accounts are never sold anything here.
  assert.deepEqual(guestLimitError("beta", "free", 100).upgrade, { eventPass: false, pro: false });
  assert.deepEqual(guestLimitError("pro_annual", "free", 2500).upgrade, { eventPass: false, pro: false });
  assert.equal(guestLimitError("free", "free", 50, "Custom words").error, "Custom words");
});

test("limit errors survive a JSON round trip and anything else reads as null", () => {
  const body = JSON.parse(JSON.stringify(guestLimitError("free", "free", 50)));
  assert.deepEqual(readLimitError(body), guestLimitError("free", "free", 50));
  assert.equal(readLimitError({ error: "This event is limited to 50 guests." }), null);
  assert.equal(readLimitError(null), null);
  assert.equal(readLimitError("guest_limit"), null);
  assert.deepEqual(readLimitError({ code: "event_limit", upgrade: { pro: "yes" } })?.upgrade, { eventPass: false, pro: false });
  assert.equal(hasUpgrade({ eventPass: false, pro: false }), false);
  assert.equal(hasUpgrade({ eventPass: true, pro: false }), true);
  assert.equal(hasUpgrade(null), false);
});

test("only ?plan=event_pass is carried through the builder", () => {
  assert.equal(parsePlanIntent("event_pass"), "event_pass");
  assert.equal(parsePlanIntent(["event_pass", "x"]), "event_pass");
  assert.equal(parsePlanIntent("pro_annual"), null);
  assert.equal(parsePlanIntent(undefined), null);
  assert.equal(withPlanIntent("/events/1/build", "event_pass"), "/events/1/build?plan=event_pass");
  assert.equal(withPlanIntent("/events/1/build?step=review", "event_pass"), "/events/1/build?step=review&plan=event_pass");
  assert.equal(withPlanIntent("/events/1/build", null), "/events/1/build");
});

test("the bulk add result keeps the upgrade options from a guest limit error", () => {
  const r = describeBulkResult(403, guestLimitError("free", "free", 50, "This import would exceed the event limit of 50 guests."));
  assert.equal(r.error, "This import would exceed the event limit of 50 guests.");
  assert.deepEqual(r.upgrade, { eventPass: true, pro: true });
  const beta = describeBulkResult(403, guestLimitError("beta", "free", 100));
  assert.equal(beta.upgrade, undefined);
  assert.equal(beta.error, "This event is limited to 100 guests.");
});

function fakeFetch(status: number, body: unknown, calls: Array<{ url: string; init?: RequestInit }>): typeof fetch {
  return (async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
}

test("Event Pass checkout posts the event and goes to the returned Stripe URL", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const visited: string[] = [];
  const result = await startEventPassCheckout("event-1", {
    fetchImpl: fakeFetch(200, { url: "https://checkout.stripe.com/c/pay/abc" }, calls),
    navigate: (url) => visited.push(url),
  });
  assert.deepEqual(result, { ok: true });
  assert.equal(calls[0].url, "/api/checkout");
  assert.equal(calls[0].init?.method, "POST");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { eventId: "event-1", tier: "event_pass" });
  assert.deepEqual(visited, ["https://checkout.stripe.com/c/pay/abc"]);
});

test("Pro checkout posts the annual plan", async () => {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const visited: string[] = [];
  await startProCheckout({ fetchImpl: fakeFetch(200, { url: "https://checkout.stripe.com/x" }, calls), navigate: (url) => visited.push(url) });
  assert.equal(calls[0].url, "/api/subscriptions/checkout");
  assert.deepEqual(JSON.parse(String(calls[0].init?.body)), { plan: "pro_annual" });
  assert.equal(visited.length, 1);
});

test("checkout failures come back as words and never navigate", async () => {
  const visited: string[] = [];
  const navigate = (url: string) => visited.push(url);
  const unavailable = await startProCheckout({ fetchImpl: fakeFetch(503, { error: "Test billing is not configured" }, []), navigate });
  assert.deepEqual(unavailable, { ok: false, error: "Checkout isn't available right now. Please try again later." });
  const taken = await startEventPassCheckout("e", { fetchImpl: fakeFetch(400, { error: "Event already has this capacity or more" }, []), navigate });
  assert.deepEqual(taken, { ok: false, error: "Event already has this capacity or more" });
  const unsafe = await startProCheckout({ fetchImpl: fakeFetch(200, { url: "javascript:alert(1)" }, []), navigate });
  assert.equal(unsafe.ok, false);
  const thrown = await startProCheckout({ fetchImpl: (async () => { throw new Error("offline"); }) as unknown as typeof fetch, navigate });
  assert.equal(thrown.ok, false);
  assert.deepEqual(visited, []);
  assert.match(describeCheckoutError(429, {}), /Too many/);
  assert.match(describeCheckoutError(401, null), /sign in/);
  assert.equal(isSafeCheckoutUrl("http://checkout.stripe.com"), false);
  assert.equal(isSafeCheckoutUrl("https://checkout.stripe.com/c"), true);
});

test("limit routes return the machine codes", async () => {
  const events = await read("src/app/api/events/route.ts");
  assert.match(events, /NextResponse\.json\(eventLimitError\(accountPlan\), \{ status: 403 \}\)/);
  const guests = await read("src/app/api/events/[eventId]/guests/route.ts");
  assert.equal(guests.match(/guestLimitError\(accountPlan, event\.tier, guestLimit\)/g)?.length, 2);
  const bulk = await read("src/app/api/events/[eventId]/guests/bulk/route.ts");
  assert.equal(bulk.match(/guestLimitError\(accountPlan, event\.tier, guestLimit,/g)?.length, 2);
  assert.doesNotMatch(bulk, /\{ error: `This import would exceed/);
});

test("scheduled SMS reminders use the owner's plan entitlement, not the event tier alone", async () => {
  const cron = await read("src/app/api/cron/send-reminders/route.ts");
  assert.doesNotMatch(cron, /event\.tier !== "free"/);
  assert.match(cron, /canUseFeature\(accountPlan, event\.tier as EventTier, "smsInvites"\)/);
  assert.match(cron, /getUserTier\(event\.user_id\)/);
});

test("the dashboard reads the free guest limit from entitlements", async () => {
  assert.equal(getEffectiveEventLimits("free", "free").guests, 50);
  const dashboard = await read("src/app/(dashboard)/dashboard/page.tsx");
  assert.doesNotMatch(dashboard, /: 15\}/);
  assert.match(dashboard, /getEffectiveEventLimits\(accountPlan, 'free'\)\.guests/);
  assert.match(dashboard, /<CheckoutButton plan="pro_annual"/);
});

test("FeatureGate no longer names the legacy tiers", async () => {
  const gate = await read("src/components/features/FeatureGate.tsx");
  assert.doesNotMatch(gate, /SUBSCRIPTION_TIERS/);
  assert.match(gate, /comes with/);
});
