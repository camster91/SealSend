import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  applyProviderSettings,
  decryptSetting,
  encryptSetting,
  planSettingsUpdate,
  previewSetting,
  refreshProviderSettings,
  resetProviderSettingsState,
  settingSource,
} from "../src/lib/provider-settings";
import { paymentsStatus } from "../src/lib/payments-status";
import { ProviderSetupError, STRIPE_WEBHOOK_EVENTS, findMissingSettings, removeStripeWebhook, setUpProviders, type StripeSetupApi } from "../src/lib/provider-setup";

const SECRET = "test-session-secret-0123456789abcdef";
const MAILGUN = { MAILGUN_API_KEY: "key-1234567890abcdef", MAILGUN_DOMAIN: "mg.example.com", FROM_EMAIL: "SealSend <hello@example.com>" };
const TWILIO = { TWILIO_ACCOUNT_SID: `AC${"a".repeat(32)}`, TWILIO_AUTH_TOKEN: "token-abcdef123456", TWILIO_FROM_NUMBER: "+14165550123" };

test("provider keys round-trip through encryption and never store the plain value", async () => {
  const stored = await encryptSetting("key-1234567890abcdef", SECRET);
  assert.match(stored, /^v1\./);
  assert.ok(!stored.includes("1234567890"));
  assert.equal(await decryptSetting(stored, SECRET), "key-1234567890abcdef");
  await assert.rejects(decryptSetting(stored, "a-different-secret"));
});

test("secret values only show their last four characters", () => {
  assert.equal(previewSetting("key-1234567890abcdef", true), "•••• cdef");
  assert.equal(previewSetting("short", true), "••••");
  assert.equal(previewSetting("mg.example.com", false), "mg.example.com");
});

test("Mailgun and Twilio must be saved complete, and formats are checked", () => {
  assert.throws(() => planSettingsUpdate({}, { FROM_EMAIL: "hello@example.com" }), /all three/);
  assert.throws(() => planSettingsUpdate({}, { ...MAILGUN, MAILGUN_DOMAIN: "not a domain" }), /domain/);
  assert.throws(() => planSettingsUpdate({}, { ...TWILIO, TWILIO_FROM_NUMBER: "416-555-0123" }), /\+1 format/);
  assert.throws(() => planSettingsUpdate({}, { TWILIO_ACCOUNT_SID: TWILIO.TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: "x" }), /phone number or a Messaging Service/);
  assert.throws(() => planSettingsUpdate({}, { SESSION_SECRET: "abc" }), /Unknown setting/);

  const plan = planSettingsUpdate({}, { ...MAILGUN, ...TWILIO });
  assert.deepEqual(Object.keys(plan.upserts).sort(), [...Object.keys(MAILGUN), ...Object.keys(TWILIO)].sort());

  // Blank fields keep what is saved, so the page never has to send secrets back.
  const keep = planSettingsUpdate(plan.next, { MAILGUN_API_KEY: "", MAILGUN_DOMAIN: "mg2.example.com" });
  assert.deepEqual(keep.upserts, { MAILGUN_DOMAIN: "mg2.example.com" });
  assert.equal(keep.next.MAILGUN_API_KEY, MAILGUN.MAILGUN_API_KEY);

  const cleared = planSettingsUpdate(plan.next, {}, Object.keys(MAILGUN));
  assert.deepEqual(cleared.deletes.sort(), Object.keys(MAILGUN).sort());
  assert.equal(cleared.next.MAILGUN_API_KEY, undefined);
});

// ---------- One key per service ----------

const SITE = "https://sealsend.test";
type Call = { method: string; url: string; body: Record<string, unknown> };

/** Answers each "METHOD url" with JSON (or a status) and remembers what was asked. */
function fakeFetch(answers: Record<string, unknown>) {
  const calls: Call[] = [];
  const fetchImpl = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url, body: init.body instanceof FormData ? { id: init.body.get("id"), url: init.body.getAll("url") } : {} });
    const answer = answers[`${method} ${url.split("?")[0]}`];
    return typeof answer === "number" ? new Response("{}", { status: answer }) : Response.json(answer ?? {});
  };
  return { calls, fetchImpl };
}

function fakeStripe({ price, fail }: { price?: { id: string; unit_amount: number }; fail?: boolean } = {}) {
  const made: Record<string, unknown[]> = { prices: [], portals: [], webhooks: [], removed: [] };
  const stripe = {
    prices: { list: async () => ({ data: price ? [price] : [] }), create: async (params: unknown) => { made.prices.push(params); return { id: "price_new" }; } },
    billingPortal: { configurations: { create: async (params: unknown) => { made.portals.push(params); return { id: "bpc_1" }; } } },
    webhookEndpoints: {
      create: async (params: unknown) => { if (fail) throw new Error("no permission"); made.webhooks.push(params); return { id: "we_1", secret: "whsec_new" }; },
      del: async (id: string) => { made.removed.push(id); if (fail) throw new Error("gone"); },
    },
  } as unknown as StripeSetupApi;
  return { made, stripeFor: () => stripe };
}

test("one Stripe key makes the price, portal and webhook", async () => {
  const plan = planSettingsUpdate({}, { STRIPE_SECRET_KEY: "sk_test_abc123" });
  const { made, stripeFor } = fakeStripe();
  const { values } = await setUpProviders(plan, { siteUrl: SITE, stripeFor });
  assert.deepEqual(values, {
    STRIPE_PRO_YEARLY_PRICE_ID: "price_new", STRIPE_PORTAL_CONFIGURATION_ID: "bpc_1", STRIPE_WEBHOOK_ID: "we_1", STRIPE_WEBHOOK_SECRET: "whsec_new",
  });
  assert.partialDeepStrictEqual(made.prices[0], { currency: "usd", unit_amount: 12499, recurring: { interval: "year" } });
  assert.partialDeepStrictEqual(made.webhooks[0], { url: `${SITE}/api/webhooks/stripe`, enabled_events: [...STRIPE_WEBHOOK_EVENTS] });

  // The same Stripe account keeps one Pro price.
  const again = fakeStripe({ price: { id: "price_old", unit_amount: 12499 } });
  assert.equal((await setUpProviders(plan, { siteUrl: SITE, stripeFor: again.stripeFor })).values.STRIPE_PRO_YEARLY_PRICE_ID, "price_old");
  assert.equal(again.made.prices.length, 0);

  // Nothing new to set up when the key didn't change.
  assert.deepEqual((await setUpProviders(planSettingsUpdate(plan.next, { STRIPE_SECRET_KEY: "" }), { siteUrl: SITE, stripeFor })).values, {});
  await assert.rejects(setUpProviders(plan, { siteUrl: SITE, stripeFor: fakeStripe({ fail: true }).stripeFor }), ProviderSetupError);
});

test("the webhook asks for every Stripe event the route handles", async () => {
  const route = await readFile("src/app/api/webhooks/stripe/route.ts", "utf8");
  const handled = [...route.matchAll(/case "([a-z_]+(?:\.[a-z_]+)+)"/g)].map((match) => match[1]);
  assert.deepEqual([...STRIPE_WEBHOOK_EVENTS].sort(), handled.sort());
});

test("what SealSend makes in Stripe is never typed, and goes when the key goes", async () => {
  assert.throws(() => planSettingsUpdate({}, { STRIPE_WEBHOOK_SECRET: "whsec_abc" }), /Unknown setting/);
  assert.throws(() => planSettingsUpdate({}, { STRIPE_SECRET_KEY: "pk_test_abc123" }), /sk_test_ or sk_live_/);
  const saved = { STRIPE_SECRET_KEY: "sk_test_abc123", STRIPE_WEBHOOK_SECRET: "whsec_a", STRIPE_WEBHOOK_ID: "we_1", ...MAILGUN };
  const plan = planSettingsUpdate(saved, {}, ["STRIPE_SECRET_KEY"]);
  assert.deepEqual(plan.next, MAILGUN);

  const { made, stripeFor } = fakeStripe({ fail: true });
  await removeStripeWebhook(saved, stripeFor); // a failure is not the owner's problem
  assert.deepEqual(made.removed, ["we_1"]);
});

test("a Mailgun key alone finds the domain, or asks when there are several", async () => {
  const typed = { MAILGUN_API_KEY: MAILGUN.MAILGUN_API_KEY };
  const list = "GET https://api.mailgun.net/v4/domains";
  const sandbox = { name: "sandbox123.mailgun.org", state: "active" };
  const one = fakeFetch({ [list]: { items: [sandbox, { name: "mg.example.com", state: "active" }, { name: "new.example.com", state: "unverified" }] } });
  assert.deepEqual(await findMissingSettings(typed, {}, one.fetchImpl), { MAILGUN_DOMAIN: "mg.example.com", FROM_EMAIL: "SealSend <hello@mg.example.com>" });

  const two = fakeFetch({ [list]: { items: [{ name: "a.com", state: "active" }, { name: "b.com", state: "active" }] } });
  await assert.rejects(findMissingSettings(typed, {}, two.fetchImpl), (error: ProviderSetupError) => {
    assert.deepEqual(error.choose, { key: "MAILGUN_DOMAIN", options: ["a.com", "b.com"] });
    return true;
  });
  await assert.rejects(findMissingSettings(typed, {}, fakeFetch({ [list]: { items: [sandbox] } }).fetchImpl), /no verified domain/);
  await assert.rejects(findMissingSettings(typed, {}, fakeFetch({ [list]: 401 }).fetchImpl), /didn't accept that key/);
});

test("Mailgun reports bounces without any copying, and sending still works if it won't", async () => {
  const plan = planSettingsUpdate({}, MAILGUN);
  const hooks = "https://api.mailgun.net/v3/domains/mg.example.com/webhooks";
  const { calls, fetchImpl } = fakeFetch({
    "GET https://api.mailgun.net/v5/accounts/http_signing_key": { http_signing_key: "signing-key" },
    [`GET ${hooks}`]: { webhooks: { delivered: { urls: ["https://other.example/hook"] }, complained: { urls: [`${SITE}/api/webhooks/mailgun`] } } },
  });
  assert.deepEqual(await setUpProviders(plan, { siteUrl: SITE, fetchImpl }), { values: { MAILGUN_WEBHOOK_SIGNING_KEY: "signing-key" }, warning: undefined });
  const changes = calls.filter((call) => call.method !== "GET");
  assert.deepEqual(changes.map((call) => `${call.method} ${call.url.replace(hooks, "")} ${call.body.id}`), ["PUT /delivered null", "POST  permanent_fail", "POST  temporary_fail", "POST  unsubscribed"]);
  assert.deepEqual(changes[0].body.url, ["https://other.example/hook", `${SITE}/api/webhooks/mailgun`], "an address that was already there stays");

  const refused = await setUpProviders(plan, { siteUrl: SITE, fetchImpl: fakeFetch({ "GET https://api.mailgun.net/v5/accounts/http_signing_key": 403 }).fetchImpl });
  assert.deepEqual(refused.values, {});
  assert.match(refused.warning ?? "", /^Saved, but/);
});

test("Twilio's number is found from the account, and OpenAI's key is checked", async () => {
  const typed = { TWILIO_ACCOUNT_SID: TWILIO.TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN: TWILIO.TWILIO_AUTH_TOKEN };
  const list = `GET https://api.twilio.com/2010-04-01/Accounts/${typed.TWILIO_ACCOUNT_SID}/IncomingPhoneNumbers.json`;
  const numbers = [{ phone_number: "+14165550123", capabilities: { sms: true } }, { phone_number: "+14165550199", capabilities: { sms: false } }];
  const found = await findMissingSettings(typed, {}, fakeFetch({ [list]: { incoming_phone_numbers: numbers } }).fetchImpl);
  assert.deepEqual(found, { TWILIO_FROM_NUMBER: "+14165550123" });
  const plan = planSettingsUpdate({}, { ...typed, ...found });
  assert.deepEqual((await setUpProviders(plan, { siteUrl: SITE })).values, { TWILIO_WEBHOOK_URL: `${SITE}/api/webhooks/twilio` });

  const openai = { OPENAI_API_KEY: "sk-proj-abcdefghijklmnop" };
  assert.deepEqual(await findMissingSettings(openai, {}, fakeFetch({}).fetchImpl), { AI_MODEL: "gpt-5-mini" });
  assert.deepEqual(await findMissingSettings(openai, { AI_MODEL: "gpt-5" }, fakeFetch({}).fetchImpl), {});
  await assert.rejects(findMissingSettings(openai, {}, fakeFetch({ "GET https://api.openai.com/v1/models": 401 }).fetchImpl), /didn't accept/);
});

test("the payments status says plainly why nobody is charged", () => {
  const keys = { keysSet: true, mode: "test" as const, keyUsable: true, beta: false };
  assert.deepEqual(paymentsStatus({ ...keys, keysSet: false, keyUsable: false }), { on: false, text: "Off: paste your Stripe secret key to turn it on." });
  assert.equal(paymentsStatus({ ...keys, mode: "live", keyUsable: false, beta: true }).on, false);
  assert.match(paymentsStatus({ ...keys, mode: "live", keyUsable: false }).text, /test-only/);
  assert.match(paymentsStatus({ ...keys, beta: true }).text, /in beta/);
  assert.deepEqual(paymentsStatus(keys), { on: true, text: "On in test mode: checkouts work, but no real money is taken." });
  assert.deepEqual(paymentsStatus({ ...keys, mode: "live" }), { on: true, text: "On: SealSend can take payments." });
});

test("saved keys override Cloudflare secrets in process.env and clearing falls back to them", () => {
  resetProviderSettingsState();
  const env: Record<string, string | undefined> = { MAILGUN_DOMAIN: "from-cloudflare.example.com" };
  applyProviderSettings(MAILGUN, env);
  assert.equal(env.MAILGUN_API_KEY, MAILGUN.MAILGUN_API_KEY);
  assert.equal(env.MAILGUN_DOMAIN, "mg.example.com");
  assert.equal(settingSource("MAILGUN_DOMAIN", env), "admin");

  applyProviderSettings({}, env);
  assert.equal(env.MAILGUN_API_KEY, undefined);
  assert.equal(env.MAILGUN_DOMAIN, "from-cloudflare.example.com");
  assert.equal(settingSource("MAILGUN_DOMAIN", env), "cloudflare");
  assert.equal(settingSource("MAILGUN_API_KEY", env), null);
});

test("refresh loads at most every 30 seconds and treats a missing table as no settings", async () => {
  resetProviderSettingsState();
  const env: Record<string, string | undefined> = {};
  const rows = [{ key: "MAILGUN_API_KEY", value_encrypted: await encryptSetting("key-abc123456789", SECRET) }];
  let loads = 0;
  const loadRows = async () => { loads++; return rows; };

  await refreshProviderSettings(loadRows, SECRET, { now: 100_000, env });
  await refreshProviderSettings(loadRows, SECRET, { now: 110_000, env });
  assert.equal(loads, 1);
  assert.equal(env.MAILGUN_API_KEY, "key-abc123456789");

  await refreshProviderSettings(async () => { throw new Error("D1_ERROR: no such table: platform_settings"); }, SECRET, { now: 200_000, env });
  assert.equal(env.MAILGUN_API_KEY, undefined);

  await refreshProviderSettings(loadRows, undefined, { now: 300_000, env });
  assert.equal(env.MAILGUN_API_KEY, undefined, "no SESSION_SECRET means nothing is loaded");
});

test("only the platform owner can reach the settings routes, and the Worker loads them", async () => {
  for (const route of ["src/app/api/account/provider-settings/route.ts", "src/app/api/account/provider-settings/test/route.ts"]) {
    const source = await readFile(route, "utf8");
    for (const handler of source.matchAll(/export async function (GET|PUT|POST)[^{]*\{\n\s*const auth = await (\w+)\(\)/g)) {
      assert.equal(handler[2], "requirePlatformOwner", `${route} ${handler[1]}`);
    }
    assert.match(source, /requirePlatformOwner\(\)/);
  }
  const worker = await readFile("worker/index.ts", "utf8");
  assert.equal((worker.match(/await loadProviderSettings\(env\)/g) ?? []).length, 2, "fetch and scheduled both load settings");
  const stripe = await readFile("src/lib/stripe.ts", "utf8");
  assert.match(stripe, /stripeInstanceKey !== key/, "a key saved on the settings page replaces the old Stripe client");
  const schema = await readFile("src/lib/db/schema.sql", "utf8");
  assert.match(schema, /CREATE TABLE IF NOT EXISTS platform_settings/);
  assert.match(schema, /is_platform_owner INTEGER NOT NULL DEFAULT 0/);
});
