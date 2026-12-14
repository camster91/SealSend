import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";

import {
  countUninvited,
  isInviteRetryable,
  RETRYABLE_INVITE_SQL,
  splitLeftoverInvites,
  STALE_PENDING_MINUTES,
} from "../src/lib/publish-invites";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const now = Date.parse("2026-12-14T12:00:00.000Z");
const minutesAgo = (m: number) => new Date(now - m * 60_000).toISOString();

test("a fresh 'pending' invite is not retried, a stale one is", () => {
  assert.equal(isInviteRetryable({ invite_status: "pending", updated_at: minutesAgo(2) }, now), false);
  assert.equal(isInviteRetryable({ invite_status: "pending", updated_at: minutesAgo(STALE_PENDING_MINUTES + 1) }, now), true);
  assert.equal(isInviteRetryable({ invite_status: "pending", updated_at: null }, now), false);
  assert.equal(isInviteRetryable({ invite_status: "failed" }, now), true);
  assert.equal(isInviteRetryable({ invite_status: "sent", updated_at: minutesAgo(60) }, now), false);
});

test("stuck guests count as uninvited again so the host can resend", () => {
  assert.equal(countUninvited([
    { email: "a@example.com", invite_status: "pending", updated_at: minutesAgo(60) },
    { email: "b@example.com", invite_status: "pending", updated_at: minutesAgo(1) },
    { phone: "+14165550100", invite_status: "not_sent" },
  ], now), 2);
});

test("rows a send left 'pending' become sent if a provider took them, else failed", () => {
  assert.deepEqual(splitLeftoverInvites(["g1", "g2", "g3"], new Set(["g2"])), { sent: ["g2"], failed: ["g1", "g3"] });
  assert.deepEqual(splitLeftoverInvites([], new Set()), { sent: [], failed: [] });
});

test("the route's SQL picks the same guests as the client rule", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE guests (id TEXT, invite_status TEXT, updated_at TEXT)");
  const insert = db.prepare("INSERT INTO guests VALUES (?, ?, ?)");
  const realNow = Date.now();
  const ago = (m: number) => new Date(realNow - m * 60_000).toISOString();
  insert.run("not_sent", "not_sent", ago(0));
  insert.run("failed", "failed", ago(0));
  insert.run("fresh", "pending", ago(1));
  insert.run("stale", "pending", ago(STALE_PENDING_MINUTES + 5));
  insert.run("sent", "sent", ago(60));
  const rows = db.prepare(`SELECT id FROM guests WHERE ${RETRYABLE_INVITE_SQL} ORDER BY id`).all() as Array<{ id: string }>;
  assert.deepEqual(rows.map((r) => r.id), ["failed", "not_sent", "stale"]);
});

test("send-invites never leaves its own guests 'pending'", () => {
  const route = read("src/app/api/events/[eventId]/send-invites/route.ts");
  assert.match(route, /\$\{RETRYABLE_INVITE_SQL\}/);
  assert.match(route, /\} finally \{[\s\S]*splitLeftoverInvites\(claimedIds, acceptedIds\)/);
  // A rejected send still has its state, so it's marked sent or failed, not dropped.
  assert.match(route, /const \{ guestId, emailOk, smsOk, errors \} = states\[index\]/);
  assert.doesNotMatch(route, /shouldn't happen with our try\/catch/);
});
