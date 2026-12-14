import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  DEFAULT_SMS_ALLOWED_COUNTRIES,
  SMS_COUNTRY_NOT_ALLOWED,
  assertSmsCountryAllowed,
  isSmsCountryAllowed,
  parseSmsAllowedCountries,
} from "../src/lib/sms-country";
import { createTwilioClient, withSmsCountryAllowlist } from "../src/lib/twilio";

test("SMS_ALLOWED_COUNTRIES defaults to US,CA and keeps only real ISO codes", () => {
  assert.deepEqual([...DEFAULT_SMS_ALLOWED_COUNTRIES], ["US", "CA"]);
  assert.deepEqual([...parseSmsAllowedCountries(undefined)], ["US", "CA"]);
  assert.deepEqual([...parseSmsAllowedCountries("")], ["US", "CA"]);
  assert.deepEqual([...parseSmsAllowedCountries(" , zz, nope")], ["US", "CA"]);
  assert.deepEqual([...parseSmsAllowedCountries(" ca , gb,ZZ")], ["CA", "GB"]);
});

test("numbers match by region, so Caribbean +1 areas are not US or CA", () => {
  const usCa = parseSmsAllowedCountries("US,CA");
  assert.equal(isSmsCountryAllowed("+14165551234", usCa), true); // Toronto
  assert.equal(isSmsCountryAllowed("+12125551234", usCa), true); // New York
  assert.equal(isSmsCountryAllowed("+18765551234", usCa), false); // Jamaica
  assert.equal(isSmsCountryAllowed("+12425551234", usCa), false); // Bahamas
  assert.equal(isSmsCountryAllowed("+447911123456", usCa), false);
  assert.equal(isSmsCountryAllowed("+33612345678", usCa), false);
  assert.equal(isSmsCountryAllowed("not a number", usCa), false);
  assert.equal(isSmsCountryAllowed("4165551234", usCa), false); // not E.164
  // No region (fictional 555 number) falls back to the calling code.
  assert.equal(isSmsCountryAllowed("+15555550123", usCa), true);
  assert.equal(isSmsCountryAllowed("+15555550123", parseSmsAllowedCountries("GB")), false);
  assert.equal(isSmsCountryAllowed("+447911123456", parseSmsAllowedCountries("GB,US")), false); // +447911 reports GG
  assert.equal(isSmsCountryAllowed("+442071234567", parseSmsAllowedCountries("GB,US")), true);
});

test("a refused number throws the reason recorded against the guest", () => {
  assert.throws(() => assertSmsCountryAllowed("+447911123456", parseSmsAllowedCountries("US,CA")), new RegExp(SMS_COUNTRY_NOT_ALLOWED));
  assert.doesNotThrow(() => assertSmsCountryAllowed("+16475550100", parseSmsAllowedCountries("US,CA")));
});

test("the app's Twilio client never calls Twilio for a refused country", async () => {
  delete process.env.SMS_ALLOWED_COUNTRIES;
  let calls = 0;
  const client = withSmsCountryAllowlist(createTwilioClient(
    { accountSid: "ACtest", username: "ACtest", password: "token" },
    async () => { calls += 1; return new Response(JSON.stringify({ sid: "SM1", status: "queued" }), { status: 201 }); },
  ));
  await assert.rejects(client.messages.create({ to: "+447911123456", body: "Hi" }), new RegExp(SMS_COUNTRY_NOT_ALLOWED));
  assert.equal(calls, 0);
  assert.equal((await client.messages.create({ to: "+14165551234", body: "Hi" })).sid, "SM1");
  assert.equal(calls, 1);
  assert.match(readFileSync("src/lib/twilio.ts", "utf8"), /withSmsCountryAllowlist\(createTwilioClient\(credentials\)\)/);
});

test("SMS_ALLOWED_COUNTRIES is declared where the other config vars are", () => {
  const cfConfig = readFileSync("cloudflare.config.ts", "utf8");
  assert.match(cfConfig, /SMS_ALLOWED_COUNTRIES: "US,CA"/);
  const envExample = readFileSync(".env.example", "utf8");
  assert.match(envExample, /^SMS_ALLOWED_COUNTRIES=US,CA$/m);
});

// Daily segment cap, against a throwaway SQLite database.
process.env.SQLITE_PATH = ":memory:";
const { exec } = await import("../src/lib/db/client");
const {
  DEFAULT_SMS_DAILY_SEGMENT_CAP,
  SMS_DAILY_CAP_MESSAGE,
  guardGuestSms,
  reserveDailySmsSegments,
  smsDailyCapKey,
  smsDailySegmentCap,
} = await import("../src/lib/sms-guard");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));

test("SMS_DAILY_SEGMENT_CAP defaults to 300 and accepts only positive integers", () => {
  assert.equal(DEFAULT_SMS_DAILY_SEGMENT_CAP, 300);
  for (const raw of [undefined, "", "abc", "0", "-5", "12.5"]) assert.equal(smsDailySegmentCap(raw), 300);
  assert.equal(smsDailySegmentCap("50"), 50);
  const cfConfig = readFileSync("cloudflare.config.ts", "utf8");
  assert.match(cfConfig, /SMS_DAILY_SEGMENT_CAP: "300"/);
  assert.match(readFileSync(".env.example", "utf8"), /^SMS_DAILY_SEGMENT_CAP=300$/m);
});

test("the cap is counted per owner per UTC day", () => {
  const lateToronto = new Date("2026-12-14T23:30:00-05:00"); // already Dec 15 in UTC
  assert.equal(smsDailyCapKey("user-1", lateToronto), "sms-daily:user-1:2026-12-15");
  assert.equal(smsDailyCapKey("user-1", new Date("2026-12-14T23:59:59Z")), "sms-daily:user-1:2026-12-14");
  assert.notEqual(smsDailyCapKey("user-1"), smsDailyCapKey("user-2"));
});

test("segments are reserved all-or-nothing up to the cap, then reset the next UTC day", async () => {
  process.env.SMS_DAILY_SEGMENT_CAP = "10";
  try {
    const day = new Date("2026-12-14T12:00:00Z");
    assert.deepEqual(await reserveDailySmsSegments("owner-a", 6, day), { success: true, remaining: 4, limit: 10 });
    assert.deepEqual(await reserveDailySmsSegments("owner-a", 5, day), { success: false, remaining: 4, limit: 10 });
    assert.deepEqual(await reserveDailySmsSegments("owner-a", 4, day), { success: true, remaining: 0, limit: 10 });
    assert.equal((await reserveDailySmsSegments("owner-a", 1, day)).success, false);
    assert.equal((await reserveDailySmsSegments("owner-a", 0, day)).success, true);
    // Another account, and the next UTC day, start fresh.
    assert.equal((await reserveDailySmsSegments("owner-b", 10, day)).success, true);
    assert.equal((await reserveDailySmsSegments("owner-a", 10, new Date("2026-12-15T00:00:01Z"))).success, true);
  } finally {
    delete process.env.SMS_DAILY_SEGMENT_CAP;
  }
});

test("guest texts stop for the account at the cap, even when the plan is unmetered", async () => {
  process.env.SMS_DAILY_SEGMENT_CAP = "3";
  try {
    const twoSegments = "x".repeat(200);
    await guardGuestSms({ to: "+14165551234", body: twoSegments, ownerUserId: "owner-c" });
    await assert.rejects(guardGuestSms({ to: "+14165551234", body: twoSegments, ownerUserId: "owner-c" }), new RegExp(SMS_DAILY_CAP_MESSAGE));
    await guardGuestSms({ to: "+14165551234", body: "short", ownerUserId: "owner-c" });
    await assert.rejects(guardGuestSms({ to: "+14165551234", body: "short", ownerUserId: "owner-c" }), (error: Error) => error.message === "Daily text message limit reached. Try again tomorrow or use email.");
    // A refused country fails first and uses none of the cap.
    await assert.rejects(guardGuestSms({ to: "+447911123456", body: "short", ownerUserId: "owner-d" }), new RegExp(SMS_COUNTRY_NOT_ALLOWED));
    assert.equal((await reserveDailySmsSegments("owner-d", 3)).success, true);
  } finally {
    delete process.env.SMS_DAILY_SEGMENT_CAP;
  }
});

test("every guest-facing SMS path runs the shared guard before Twilio", () => {
  for (const path of [
    "src/app/api/events/[eventId]/send-invites/route.ts",
    "src/app/api/events/[eventId]/send-reminders/route.ts",
    "src/app/api/cron/send-reminders/route.ts",
    "src/lib/messages/dispatch-announcement.ts",
  ]) {
    const source = readFileSync(path, "utf8");
    const guard = source.indexOf("await guardGuestSms(");
    assert.ok(guard > 0, `${path} must call guardGuestSms`);
    assert.ok(guard < source.indexOf("messages.create("), `${path} must guard before sending`);
  }
});
