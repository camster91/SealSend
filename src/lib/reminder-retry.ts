import { SQL_NOW, type Statement } from "@/lib/db/sqlite-dialect";

/**
 * The scheduled reminder job claims a guest (sets reminder_sent_at) before sending and counts the
 * claim in reminder_attempts. A guest it couldn't reach is released for a later run, at most this
 * many claims in all, so a broken address isn't retried every 15 minutes for the whole window.
 */
export const REMINDER_MAX_ATTEMPTS = 3;

export type ReminderAttempt = {
  emailOk: boolean;
  smsOk: boolean;
  /** A channel was stopped by the account's daily email quota or the event's SMS allowance. */
  quotaLimited: boolean;
  /** A channel failed for any other reason (provider error, invalid phone, ...). */
  otherFailure: boolean;
};

/**
 * What happens to a claimed guest after one attempt:
 * - "sent": a channel went out, keep the claim.
 * - "retry": every channel failed in a way a later run may get past; release the claim.
 * - "give_up": only quotas stopped it, and retrying every run can't help; release the claim but
 *   use up the attempts, so the cron stops and the host can still send a manual reminder.
 */
export function reminderClaimOutcome(attempt: ReminderAttempt): "sent" | "retry" | "give_up" {
  if (attempt.emailOk || attempt.smsOk) return "sent";
  if (attempt.quotaLimited && !attempt.otherFailure) return "give_up";
  return "retry";
}

/** Claims unclaimed guests that still have attempts left, counting the attempt. RETURNING id. */
export function claimRemindersStatement(eventId: string, guestIds: string[]): Statement {
  return {
    text: `UPDATE guests SET reminder_sent_at = ${SQL_NOW}, reminder_attempts = COALESCE(reminder_attempts, 0) + 1, updated_at = ${SQL_NOW}
      WHERE event_id = $1 AND reminder_sent_at IS NULL AND COALESCE(reminder_attempts, 0) < $3
        AND id IN (SELECT value FROM json_each($2))
      RETURNING id`,
    params: [eventId, guestIds, REMINDER_MAX_ATTEMPTS],
  };
}

/** Releases claims so a later run can retry; `giveUp` also spends the remaining attempts. */
export function releaseRemindersStatement(guestIds: string[], giveUp = false): Statement {
  return {
    text: `UPDATE guests SET reminder_sent_at = NULL, updated_at = ${SQL_NOW},
        reminder_attempts = CASE WHEN $2 THEN max(COALESCE(reminder_attempts, 0), $3) ELSE reminder_attempts END
      WHERE id IN (SELECT value FROM json_each($1))`,
    params: [guestIds, giveUp, REMINDER_MAX_ATTEMPTS],
  };
}
