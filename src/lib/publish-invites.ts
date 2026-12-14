/**
 * Publish sends the invites in the same step. These helpers keep the wording and the
 * follow-up send the same in the builder and on the event page. The send itself is the
 * guest list's own route (/send-invites), so its limits and checks all still apply.
 */

import { sqlNowPlus } from "@/lib/db/sqlite-dialect";

/** CASL: the host must say these guests expect to hear from them before anything is sent. */
export const CONTACT_CONFIRMATION_LABEL = "These guests know me and expect to hear from me.";

export const PUBLISH_AND_SEND_LABEL = "Publish and send invites";

type InviteCandidate = {
  email?: string | null;
  phone?: string | null;
  invite_status?: string | null;
  updated_at?: string | Date | null;
};

/**
 * The send route marks guests 'pending' while it sends. A row still 'pending' after this long
 * is from a send that died part-way, so it can be sent again.
 */
export const STALE_PENDING_MINUTES = 15;

/** SQL twin of isInviteRetryable, for the guests table. */
export const RETRYABLE_INVITE_SQL = `(invite_status IN ('not_sent', 'failed')
  OR (invite_status = 'pending' AND updated_at < ${sqlNowPlus(`-${STALE_PENDING_MINUTES} minutes`)}))`;

/** True when the send route would (re)try this guest's invite. Same rule as the route's SQL. */
export function isInviteRetryable(guest: InviteCandidate, now: number = Date.now()): boolean {
  if (guest.invite_status === "not_sent" || guest.invite_status === "failed") return true;
  if (guest.invite_status !== "pending") return false;
  const at = guest.updated_at ? new Date(guest.updated_at).getTime() : Number.NaN;
  return Number.isFinite(at) && now - at > STALE_PENDING_MINUTES * 60_000;
}

/** Guests the send route would try: a way to reach them and no invite out yet. Same rule as the guest list. */
export function countUninvited(guests: InviteCandidate[], now: number = Date.now()): number {
  return guests.filter((g) => Boolean(g.email || g.phone) && isInviteRetryable(g, now)).length;
}

/** After a send request, rows it claimed that are still 'pending': sent if a provider took them, else failed. */
export function splitLeftoverInvites(claimedIds: string[], acceptedIds: ReadonlySet<string>) {
  return {
    sent: claimedIds.filter((id) => acceptedIds.has(id)),
    failed: claimedIds.filter((id) => !acceptedIds.has(id)),
  };
}

const guestsWord = (n: number) => `${n} ${n === 1 ? "guest" : "guests"}`;

/** One line under the button so the host knows who gets an invite. */
export function publishInviteNote(uninvited: number): string {
  return `Invites go to ${guestsWord(uninvited)} who ${uninvited === 1 ? "hasn't" : "haven't"} been invited yet.`;
}

export function publishAndSendConfirm(uninvited: number) {
  return {
    title: `Publish and send invites to ${guestsWord(uninvited)}?`,
    description: "Your invite goes live, and each guest who hasn't been invited yet gets it now.",
    confirmLabel: "Publish and send",
    checkboxLabel: CONTACT_CONFIRMATION_LABEL,
    tone: "default" as const,
  };
}

export interface InviteSendResult {
  tone: "success" | "error";
  message: string;
  /** One plain line for the "Your invite is live" screen, in guests rather than messages. */
  summary: string;
}

/** "Invites sent to 12 guests." / "3 couldn't be sent — check the guest list." */
function guestSummary(sentGuests: number, failedGuests: number): string {
  const sentLine = sentGuests > 0 ? `Invites sent to ${guestsWord(sentGuests)}.` : "";
  const failedLine = failedGuests > 0 ? `${failedGuests} couldn't be sent — check the guest list.` : "";
  return [sentLine, failedLine].filter(Boolean).join(" ");
}

const LATER = "You can send them from your guest list.";

/** Turns the send-invites response into one line a host can read. */
export function describeInviteSend(ok: boolean, body: unknown): InviteSendResult {
  const json = (body && typeof body === "object" ? body : {}) as {
    error?: unknown;
    sent?: unknown;
    failed?: unknown;
    sms_sent?: unknown;
    sms_failed?: unknown;
    guests_sent?: unknown;
    guests_failed?: unknown;
  };
  if (!ok) {
    const reason = typeof json.error === "string" && json.error ? ` ${json.error}` : "";
    return {
      tone: "error",
      message: `Your invite is live, but the invites weren't sent.${reason} ${LATER}`,
      summary: `The invites weren't sent.${reason} ${LATER}`,
    };
  }
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const sent = num(json.sent);
  const failed = num(json.failed);
  const smsSent = num(json.sms_sent);
  const smsFailed = num(json.sms_failed);
  const parts: string[] = [];
  if (sent > 0) parts.push(`${sent} email${sent !== 1 ? "s" : ""} sent`);
  if (failed > 0) parts.push(`${failed} email${failed !== 1 ? "s" : ""} failed`);
  if (smsSent > 0) parts.push(`${smsSent} text${smsSent !== 1 ? "s" : ""} sent`);
  if (smsFailed > 0) parts.push(`${smsFailed} text${smsFailed !== 1 ? "s" : ""} failed`);
  // Older responses have no per-guest counts; messages sent is the closest stand-in.
  const sentGuests = typeof json.guests_sent === "number" ? json.guests_sent : sent + smsSent;
  const failedGuests = typeof json.guests_failed === "number" ? json.guests_failed : failed + smsFailed;
  const summary = guestSummary(sentGuests, failedGuests);
  if (parts.length === 0) {
    return { tone: "error", message: `Your invite is live, but no invites could be sent. ${LATER}`, summary: `No invites could be sent. ${LATER}` };
  }
  if (failed > 0 || smsFailed > 0) return { tone: "error", message: `Your invite is live. ${parts.join(", ")}. ${LATER}`, summary };
  return { tone: "success", message: `Your invite is live. ${parts.join(", ")}.`, summary };
}

/** Sends to every guest not invited yet, through the guest list's own route. Never throws. */
export async function sendInvitesAfterPublish(
  eventId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<InviteSendResult> {
  try {
    const res = await fetchImpl(`/api/events/${eventId}/send-invites`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      // The host ticked CONTACT_CONFIRMATION_LABEL in the publish dialog.
      body: JSON.stringify({ contactConfirmed: true }),
    });
    const body: unknown = await res.json().catch(() => null);
    return describeInviteSend(res.ok, body);
  } catch {
    return describeInviteSend(false, null);
  }
}
