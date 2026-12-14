import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  CONTACT_CONFIRMATION_MESSAGE,
  contactConfirmationAudit,
  contactConfirmationError,
} from "../src/lib/guest-contact-confirmation";
import { isReminderTarget, REMINDER_TARGET_SQL } from "../src/lib/reminder-targets";

test("contact confirmation: missing, false or odd bodies are rejected with the exact message", () => {
  assert.equal(CONTACT_CONFIRMATION_MESSAGE, "Please confirm these guests know you and expect to hear from you.");
  for (const body of [undefined, null, {}, { contactConfirmed: false }, { contactConfirmed: "true" }, { contactConfirmed: 1 }, "x", []]) {
    assert.equal(contactConfirmationError(body), CONTACT_CONFIRMATION_MESSAGE, JSON.stringify(body));
  }
  assert.equal(contactConfirmationError({ contactConfirmed: true }), null);
});

test("contact confirmation: audit record carries kind and count", () => {
  assert.deepEqual(contactConfirmationAudit("reminders", 4), { action: "guest_contact_confirmed", metadata: { kind: "reminders", count: 4 } });
});

test("reminder targeting: never invited, declined and replied guests are excluded", () => {
  const sent = { invite_status: "sent", reminder_sent_at: null };
  assert.equal(isReminderTarget({ ...sent, invite_status: "not_sent" }, null), false);
  assert.equal(isReminderTarget({ ...sent, invite_status: "failed" }, null), false);
  assert.equal(isReminderTarget(sent, "not_attending"), false);
  assert.equal(isReminderTarget(sent, "attending"), false);
  assert.equal(isReminderTarget(sent, "maybe"), false);
  assert.equal(isReminderTarget({ ...sent, reminder_sent_at: new Date() }, null), false);
  assert.equal(isReminderTarget(sent, null), true);
});

test("reminder targeting: cron mode skips only decliners, still needs an invitation", () => {
  const sent = { invite_status: "sent", reminder_sent_at: null };
  assert.equal(isReminderTarget({ ...sent, invite_status: "not_sent" }, null, { includeReplied: true }), false);
  assert.equal(isReminderTarget(sent, "not_attending", { includeReplied: true }), false);
  assert.equal(isReminderTarget(sent, "attending", { includeReplied: true }), true);
  assert.equal(isReminderTarget(sent, null, { includeReplied: true }), true);
  assert.match(REMINDER_TARGET_SQL, /invite_status IN \('sent', 'accepted'\)/);
});

test("reminder targeting: a guest who opened their invite link (accepted) still gets reminders", () => {
  const accepted = { invite_status: "accepted", reminder_sent_at: null };
  assert.equal(isReminderTarget(accepted, null), true);
  assert.equal(isReminderTarget(accepted, "attending", { includeReplied: true }), true);
  assert.equal(isReminderTarget(accepted, "not_attending", { includeReplied: true }), false);
  assert.equal(isReminderTarget({ ...accepted, reminder_sent_at: new Date() }, null), false);
});

test("routes wire the confirmation and targeting rule", async () => {
  const read = (p: string) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
  for (const [file, kind] of [
    ["src/app/api/events/[eventId]/send-invites/route.ts", "invites"],
    ["src/app/api/events/[eventId]/send-reminders/route.ts", "reminders"],
    ["src/app/api/events/[eventId]/announcements/route.ts", "announcement"],
  ] as const) {
    const src = await read(file);
    assert.match(src, /contactConfirmationError\(/, file);
    assert.match(src, /status: 400/, file);
    assert.ok(src.includes(`recordGuestContactConfirmation(`) && src.includes(`"${kind}"`), file);
    assert.ok(src.indexOf("contactConfirmationError(") < src.indexOf("recordGuestContactConfirmation("), file);
  }
  const reminders = await read("src/app/api/events/[eventId]/send-reminders/route.ts");
  assert.match(reminders, /isReminderTarget|REMINDER_TARGET_SQL/);
  const cron = await read("src/app/api/cron/send-reminders/route.ts");
  assert.match(cron, /REMINDER_TARGET_SQL/);
  assert.match(reminders, /invite_status IN \('sent', 'accepted'\) AND g\.reminder_sent_at IS NULL/);
  const modal = await read("src/components/dashboard/SendAnnouncementModal.tsx");
  assert.match(modal, /contactConfirmed: true/);
  const page = await read("src/app/(dashboard)/events/[eventId]/guests/page.tsx");
  assert.equal((page.match(/contactConfirmed: true/g) ?? []).length, 2);
});

test("fix round: cron uses latest response, trap includes inputs, UI counts with the rule, scripts send the flag", async () => {
  const read = (p: string) => readFile(new URL(`../${p}`, import.meta.url), "utf8");
  const cron = await read("src/app/api/cron/send-reminders/route.ts");
  // SQLite has no LATERAL: the latest response per guest is the ROW_NUMBER() = 1 row of a window.
  assert.match(cron, /ROW_NUMBER\(\) OVER \(PARTITION BY guest_id ORDER BY updated_at DESC NULLS LAST, created_at DESC\) AS response_rank/);
  assert.match(cron, /\) r ON r\.guest_id = g\.id AND r\.response_rank = 1/);
  assert.ok(!cron.includes("LEFT JOIN rsvp_responses"));
  const feedback = await read("src/components/ui/Feedback.tsx");
  assert.ok(feedback.includes('"input:not([disabled]), button:not([disabled])"'));
  assert.ok(feedback.indexOf("<input") < feedback.indexOf("onAnswer(true)"));
  const page = await read("src/app/(dashboard)/events/[eventId]/guests/page.tsx");
  assert.ok(page.includes("isReminderTarget(g, g.reply_status)"));
  assert.ok(page.includes("Everyone has already replied"));
  const script = await read("scripts/test/test-integration.ts");
  assert.ok(script.includes("contactConfirmed: true"));
});

test("latest reply wins: a stale decline must not gate a newer reply (helper takes the latest status)", () => {
  const sent = { invite_status: "sent", reminder_sent_at: null };
  assert.equal(isReminderTarget(sent, "attending", { includeReplied: true }), true);
  assert.equal(isReminderTarget(sent, "not_attending", { includeReplied: true }), false);
});
