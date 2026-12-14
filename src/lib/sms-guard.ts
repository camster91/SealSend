import { consumeQuota } from "@/lib/rate-limit";
import { countSmsSegments } from "@/lib/messages/cost-estimate";
import { assertSmsCountryAllowed } from "@/lib/sms-country";

/**
 * Per-account cap on SMS segments per UTC day. It applies to every plan,
 * including the beta and unmetered tiers, so one throwaway account can't run
 * up the Twilio bill with invites, reminders and long announcements.
 * Counted against the event owner, in rate_limit_attempts (one row per segment).
 */
export const DEFAULT_SMS_DAILY_SEGMENT_CAP = 300;
const DAY_SECONDS = 24 * 60 * 60;

export const SMS_DAILY_CAP_MESSAGE = "Daily text message limit reached. Try again tomorrow or use email.";

export function smsDailySegmentCap(raw: string | undefined = process.env.SMS_DAILY_SEGMENT_CAP): number {
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : DEFAULT_SMS_DAILY_SEGMENT_CAP;
}

/** One key per owner per UTC day, so the count resets at midnight UTC. */
export function smsDailyCapKey(ownerUserId: string, now: Date = new Date()): string {
  return `sms-daily:${ownerUserId}:${now.toISOString().slice(0, 10)}`;
}

export class SmsDailyCapError extends Error {
  constructor() {
    super(SMS_DAILY_CAP_MESSAGE);
    this.name = "SmsDailyCapError";
  }
}

/** Reserves `segments` for the owner today. All-or-nothing; zero is always allowed. */
export async function reserveDailySmsSegments(
  ownerUserId: string,
  segments: number,
  now: Date = new Date(),
): Promise<{ success: boolean; remaining: number; limit: number }> {
  const limit = smsDailySegmentCap();
  if (segments <= 0) return { success: true, remaining: limit, limit };
  const result = await consumeQuota(smsDailyCapKey(ownerUserId, now), segments, { max: limit, windowSeconds: DAY_SECONDS });
  return { success: result.success, remaining: result.remaining, limit };
}

/**
 * Every guest-facing SMS (invites, reminders, announcements) calls this right
 * before Twilio. It throws, with the reason to record against the send, when
 * the number's country isn't allowed or the owner's daily cap is used up.
 */
export async function guardGuestSms(input: { to: string; body: string; ownerUserId: string }): Promise<void> {
  assertSmsCountryAllowed(input.to);
  const reserved = await reserveDailySmsSegments(input.ownerUserId, countSmsSegments(input.body));
  if (!reserved.success) throw new SmsDailyCapError();
}
