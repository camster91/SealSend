import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { isAuthorizedCron } from "@/lib/auth/cron-auth";
import { SQL_NOW } from "@/lib/db/sqlite-dialect";
import { dispatchAnnouncement, reclaimStalledAnnouncements } from "@/lib/messages/dispatch-announcement";
import { isEmailConfigured } from "@/lib/email";
import { isTwilioConfigured } from "@/lib/twilio";

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET) return NextResponse.json({ error: "Cron secret not configured" }, { status: 500 });
  if (!isAuthorizedCron(request)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  // Announcements left 'processing' by a cut-off send go back in the queue to be resumed below.
  const reclaimed = await reclaimStalledAnnouncements();
  // With no provider, every delivery would fail: leave scheduled announcements queued until one is set up.
  if (!isEmailConfigured() && !isTwilioConfigured()) return NextResponse.json({ checked: 0, dispatched: 0, reclaimed: reclaimed.length, skipped: "no_provider" });
  // Only a candidate list: dispatchAnnouncement claims each one atomically, so an
  // overlapping run that picks the same ids skips the ones it loses.
  const ids = (await query<{ id: string }>(
    `SELECT id FROM event_announcements
     WHERE status = 'queued' AND approved_at IS NOT NULL AND scheduled_at <= ${SQL_NOW}
     ORDER BY scheduled_at ASC LIMIT 25`,
  )).map((row) => row.id);
  const results = [];
  for (const id of ids) results.push(await dispatchAnnouncement(id));
  return NextResponse.json({ checked: ids.length, reclaimed: reclaimed.length, dispatched: results.filter((result) => result.dispatched).length, results });
}

export const POST = GET;
