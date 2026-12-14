import test from "node:test";
import assert from "node:assert/strict";
import { openTestDb } from "../src/lib/db/sqlite-local";
import {
  claimRemindersStatement,
  releaseRemindersStatement,
  reminderClaimOutcome,
  REMINDER_MAX_ATTEMPTS,
} from "../src/lib/reminder-retry";

const event = "00000000-0000-4000-8000-000000000031";
const host = "00000000-0000-4000-8000-000000000032";
const guest = "00000000-0000-4000-8000-000000000033";
const other = "00000000-0000-4000-8000-000000000034";

test("a reminder attempt is kept when any channel went out, retried on provider errors, and dropped on quota alone", () => {
  const none = { emailOk: false, smsOk: false, quotaLimited: false, otherFailure: false };
  assert.equal(reminderClaimOutcome({ ...none, emailOk: true, otherFailure: true }), "sent");
  assert.equal(reminderClaimOutcome({ ...none, smsOk: true, quotaLimited: true }), "sent");
  assert.equal(reminderClaimOutcome({ ...none, otherFailure: true }), "retry");
  assert.equal(reminderClaimOutcome({ ...none, quotaLimited: true, otherFailure: true }), "retry");
  assert.equal(reminderClaimOutcome({ ...none, quotaLimited: true }), "give_up");
});

test("the reminder cron claims a failing guest at most REMINDER_MAX_ATTEMPTS times", async () => {
  const db = openTestDb();
  try {
    await db.query("INSERT INTO admin_users (id, email, password) VALUES ($1, 'host@example.com', 'x')", [host]);
    await db.query("INSERT INTO events (id, user_id, title, slug) VALUES ($1, $2, 'Party', 'party')", [event, host]);
    await db.query("INSERT INTO guests (id, event_id, name, email, invite_status) VALUES ($1, $3, 'A', 'a@example.com', 'sent'), ($2, $3, 'B', 'b@example.com', 'sent')", [guest, other, event]);
    const claim = async () => {
      const { text, params } = claimRemindersStatement(event, [guest]);
      return (await db.query<{ id: string }>(text, params)).map((row) => row.id);
    };
    const release = async (giveUp = false) => {
      const { text, params } = releaseRemindersStatement([guest], giveUp);
      await db.query(text, params);
    };
    const state = async () => db.queryOne<{ reminder_sent_at: Date | null; reminder_attempts: number | null }>(
      "SELECT reminder_sent_at, reminder_attempts FROM guests WHERE id = $1", [guest],
    );

    for (let attempt = 1; attempt <= REMINDER_MAX_ATTEMPTS; attempt++) {
      assert.deepEqual(await claim(), [guest], `attempt ${attempt}`);
      // A claimed guest can't be claimed again by an overlapping run.
      assert.deepEqual(await claim(), []);
      await release();
      assert.deepEqual(await state(), { reminder_sent_at: null, reminder_attempts: attempt });
    }
    assert.deepEqual(await claim(), [], "out of attempts");
    // The other guest is untouched.
    assert.equal((await db.queryOne<{ reminder_attempts: number | null }>("SELECT reminder_attempts FROM guests WHERE id = $1", [other]))?.reminder_attempts, null);

    // A quota-only failure releases the claim but uses up the remaining attempts at once.
    await db.query("UPDATE guests SET reminder_attempts = NULL WHERE id = $1", [guest]);
    assert.deepEqual(await claim(), [guest]);
    await release(true);
    assert.deepEqual(await state(), { reminder_sent_at: null, reminder_attempts: REMINDER_MAX_ATTEMPTS });
    assert.deepEqual(await claim(), []);
  } finally {
    db.handle.close();
  }
});
