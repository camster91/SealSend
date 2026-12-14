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
