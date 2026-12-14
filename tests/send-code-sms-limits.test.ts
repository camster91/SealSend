import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

process.env.SQLITE_PATH = ":memory:";
process.env.SESSION_SECRET ??= "test-session-secret-for-local-unit-tests";
process.env.COMMUNICATIONS_TEST_ONLY = "false";
process.env.TRUST_CF_CONNECTING_IP = "true";
process.env.TWILIO_ACCOUNT_SID = "ACtest";
process.env.TWILIO_AUTH_TOKEN = "token";
process.env.TWILIO_FROM_NUMBER = "+15005550006";
delete process.env.TWILIO_MESSAGING_SERVICE_SID;
delete process.env.SMS_ALLOWED_COUNTRIES;

// Stand in for Twilio, so nothing leaves the test and every attempted text is counted.
const texted: string[] = [];
globalThis.fetch = (async (_url: string, init: RequestInit) => {
  texted.push((init.body as URLSearchParams).get("To") ?? "");
  return new Response(JSON.stringify({ sid: `SM${texted.length}`, status: "queued" }), { status: 201 });
}) as typeof fetch;

const { exec, query, queryOne } = await import("../src/lib/db/client");
const sendCode = await import("../src/app/api/auth/send-code/route");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));

async function requestCode(phone: string, ip: string) {
  const response = await (sendCode.POST as unknown as (request: Request) => Promise<Response>)(
    new Request("https://sealsend.test/api/auth/send-code", {
      method: "POST",
      headers: { "cf-connecting-ip": ip },
      body: JSON.stringify({ method: "phone", phone }),
    }),
  );
  return { status: response.status, body: (await response.json()) as { error?: string; success?: boolean } };
}

const codesFor = async (phone: string) =>
  Number((await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM auth_codes WHERE phone = $1", [phone]))!.n);

test("text sign-in refuses a number outside the allowed countries without creating a code", async () => {
  for (const phone of ["+447911123456", "+18765551234"]) {
    const { status, body } = await requestCode(phone, "203.0.113.1");
    assert.equal(status, 400);
    assert.equal(body.error, "Text-message sign-in isn't available for this country yet. Use your email instead.");
    assert.equal(await codesFor(phone), 0);
  }
  assert.deepEqual(texted, []);
});

test("an allowed number gets its code, and one IP gets at most 3 texts per 10 minutes", async () => {
  const ip = "203.0.113.2";
  for (const phone of ["+14165550101", "+14165550102", "+14165550103"]) {
    const { status, body } = await requestCode(phone, ip);
    assert.equal(status, 200, body.error);
    assert.equal(await codesFor(phone), 1);
  }
  const fourth = await requestCode("+14165550104", ip);
  assert.equal(fourth.status, 429);
  assert.equal(await codesFor("+14165550104"), 0);
  assert.deepEqual(texted, ["+14165550101", "+14165550102", "+14165550103"]);
});

test("sign-in texts stop at 60 an hour overall and log an [sms-cap] warning", async () => {
  const already = Number((await queryOne<{ n: number }>("SELECT COUNT(*) AS n FROM rate_limit_attempts WHERE key = 'send-code-global:phone'"))!.n);
  for (let i = already; i < 60; i++) await query("INSERT INTO rate_limit_attempts (key) VALUES ('send-code-global:phone')");
  const warnings: string[] = [];
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { warnings.push(args.join(" ")); };
  try {
    const { status } = await requestCode("+16475550199", "203.0.113.3");
    assert.equal(status, 429);
  } finally {
    console.warn = warn;
  }
  assert.ok(warnings.some((line) => line.startsWith("[sms-cap]")), "expected an [sms-cap] warning");
  assert.equal(await codesFor("+16475550199"), 0);
});
