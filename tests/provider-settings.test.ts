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
  assert.throws(() => planSettingsUpdate({}, { OPENAI_API_KEY: "sk-abc" }), /Unknown setting/);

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

test("Stripe keys are checked and saved as a pair", () => {
  const STRIPE = { STRIPE_SECRET_KEY: "sk_test_abc123", STRIPE_WEBHOOK_SECRET: "whsec_abc123" };
  assert.throws(() => planSettingsUpdate({}, { STRIPE_SECRET_KEY: "sk_test_abc123" }), /webhook signing secret/);
  assert.throws(() => planSettingsUpdate({}, { STRIPE_PRO_YEARLY_PRICE_ID: "price_abc" }), /secret key and the webhook/);
  assert.throws(() => planSettingsUpdate({}, { ...STRIPE, STRIPE_SECRET_KEY: "pk_test_abc123" }), /sk_test_ or sk_live_/);
  assert.throws(() => planSettingsUpdate({}, { ...STRIPE, STRIPE_WEBHOOK_SECRET: "abc" }), /whsec_/);
  assert.throws(() => planSettingsUpdate({}, { ...STRIPE, STRIPE_PRO_YEARLY_PRICE_ID: "prod_abc" }), /price_/);

  const plan = planSettingsUpdate({}, { ...STRIPE, STRIPE_PRO_YEARLY_PRICE_ID: "price_abc" });
  assert.deepEqual(Object.keys(plan.upserts).sort(), ["STRIPE_PRO_YEARLY_PRICE_ID", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]);
  // The price ID is optional, so it can be removed on its own.
  assert.deepEqual(planSettingsUpdate(plan.next, {}, ["STRIPE_PRO_YEARLY_PRICE_ID"]).deletes, ["STRIPE_PRO_YEARLY_PRICE_ID"]);
  assert.throws(() => planSettingsUpdate(plan.next, {}, ["STRIPE_WEBHOOK_SECRET"]), /secret key and the webhook/);
  assert.equal(previewSetting(STRIPE.STRIPE_SECRET_KEY, true), "•••• c123");
});

test("the payments status says plainly why nobody is charged", () => {
  const keys = { keysSet: true, mode: "test" as const, keyUsable: true, beta: false };
  assert.deepEqual(paymentsStatus({ ...keys, keysSet: false, keyUsable: false }), { on: false, text: "Off: add the secret key and webhook signing secret to turn it on." });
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
