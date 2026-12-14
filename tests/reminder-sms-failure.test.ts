import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { reminderClaimOutcome } from "../src/lib/reminder-retry";

test("a reminder email that went out keeps the claim even when the SMS step fails", () => {
  assert.equal(reminderClaimOutcome({ emailOk: true, smsOk: false, quotaLimited: false, otherFailure: true }), "sent");
});

test("the scheduled reminder job catches SMS-step errors inside the guest's attempt", () => {
  const src = readFileSync(new URL("../src/app/api/cron/send-reminders/route.ts", import.meta.url), "utf8");
  const sms = src.indexOf("// Send SMS reminder");
  const tryAt = src.indexOf("try {", sms);
  const reserveAt = src.indexOf("reserveSmsSegments(", sms);
  const outerCatch = src.indexOf("SMS step failed for guest=", sms);
  assert.ok(sms > 0 && tryAt > sms && tryAt < reserveAt, "the SMS reservation runs inside a try");
  assert.ok(outerCatch > reserveAt, "an outer catch keeps the email result");
});
