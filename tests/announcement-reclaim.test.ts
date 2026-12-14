import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// One in-memory SQLite database shared through src/lib/db/client.ts. No email provider is set up,
// so any send the dispatcher attempts fails, which shows exactly which deliveries it tried.
process.env.SQLITE_PATH = ":memory:";

const { exec, query, queryOne } = await import("../src/lib/db/client");
const { dispatchAnnouncement, reclaimStalledAnnouncements } = await import("../src/lib/messages/dispatch-announcement");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);

async function seedAnnouncement(slug: string, deliveries: Array<[name: string, status: string, updatedMinutesAgo: number]>, attemptCount = 1) {
  const host = (await queryOne<{ id: string }>("INSERT INTO admin_users (email, password) VALUES ($1, 'x') RETURNING id", [`${slug}@example.com`]))!.id;
  const event = (await queryOne<{ id: string }>(
    "INSERT INTO events (user_id, title, slug, status) VALUES ($1, $2, $2, 'published') RETURNING id", [host, slug],
  ))!.id;
  const announcement = (await queryOne<{ id: string }>(
    `INSERT INTO event_announcements (event_id, subject, message, status, attempt_count, scheduled_at, approved_at)
     VALUES ($1, 'Parking', 'Use the side lot.', 'processing', $2, $3, $3) RETURNING id`,
    [event, attemptCount, minutesAgo(30)],
  ))!.id;
  for (const [name, status, updatedMinutesAgo] of deliveries) {
    const guest = (await queryOne<{ id: string }>(
      "INSERT INTO guests (event_id, name, email, invite_status) VALUES ($1, $2, $3, 'sent') RETURNING id", [event, name, `${name}@example.com`],
    ))!.id;
    await query(
      `INSERT INTO announcement_deliveries (announcement_id, guest_id, channel, recipient, status, updated_at)
       VALUES ($1, $2, 'email', $3, $4, $5)`,
      [announcement, guest, `${name}@example.com`, status, minutesAgo(updatedMinutesAgo)],
    );
  }
  return announcement;
}

const announcementRow = (id: string) => queryOne<{ status: string; sent_to_count: number }>(
  "SELECT status, sent_to_count FROM event_announcements WHERE id = $1", [id],
);
const deliveryStatuses = async (id: string) => Object.fromEntries((await query<{ recipient: string; status: string }>(
  "SELECT recipient, status FROM announcement_deliveries WHERE announcement_id = $1", [id],
)).map((row) => [row.recipient.split("@")[0], row.status]));

test("a send cut off mid-way is requeued and resumed without resending accepted deliveries", async () => {
  const stalled = await seedAnnouncement("stalled", [["ann", "accepted", 20], ["ben", "sending", 20], ["cy", "queued", 20]]);
  const running = await seedAnnouncement("running", [["dee", "accepted", 1], ["eve", "queued", 20]]);

  assert.deepEqual(await reclaimStalledAnnouncements(), [stalled]);
  assert.equal((await announcementRow(stalled))!.status, "queued");
  assert.equal((await announcementRow(running))!.status, "processing", "a send still making progress is left alone");
  // The one cut off mid-send may have gone out, so it is failed rather than resent.
  assert.deepEqual(await deliveryStatuses(stalled), { ann: "accepted", ben: "failed", cy: "queued" });
  assert.deepEqual(await reclaimStalledAnnouncements(), [], "reclaimed once");

  const result = await dispatchAnnouncement(stalled);
  assert.deepEqual({ dispatched: result.dispatched, sent: result.sent, failed: result.failed }, { dispatched: true, sent: 0, failed: 1 });
  assert.deepEqual(await deliveryStatuses(stalled), { ann: "accepted", ben: "failed", cy: "failed" });
  // Totals cover the whole announcement, not only the resumed part.
  assert.deepEqual({ ...(await announcementRow(stalled)) }, { status: "partially_failed", sent_to_count: 1 });
});

test("an announcement that keeps stalling is failed after five dispatch attempts", async () => {
  const stuck = await seedAnnouncement("stuck", [["fay", "queued", 20]], 5);
  assert.deepEqual(await reclaimStalledAnnouncements(), [stuck]);
  assert.equal((await announcementRow(stuck))!.status, "failed");
});
