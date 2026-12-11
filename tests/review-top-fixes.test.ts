import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { containsLink } from "../src/lib/comment-spam";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("scheduled announcements and reminders have cron triggers", () => {
  // worker/index.ts imports a vinext virtual module, so read its source instead.
  const worker = read("worker/index.ts");
  assert.match(worker, /"\*\/5 \* \* \* \*": "\/api\/cron\/send-announcements"/);
  assert.match(worker, /"\*\/15 \* \* \* \*": "\/api\/cron\/send-reminders"/);
  const schedules = [...worker.matchAll(/^\s*"([^"]+)": "\/api\/cron\//gm)].map((match) => match[1]);
  assert.equal(schedules.length, 5);
  const config = read("cloudflare.config.ts");
  for (const schedule of schedules) {
    assert.ok(config.includes(`schedule: "${schedule}"`), `cloudflare.config.ts is missing ${schedule}`);
  }
});

test("email-dependent crons skip while no provider is configured", () => {
  for (const route of ["send-announcements", "send-reminders"]) {
    assert.match(read(`src/app/api/cron/${route}/route.ts`), /!isEmailConfigured\(\) && !isTwilioConfigured\(\)/);
  }
});

test("sign-in codes have daily per-address and hourly global caps", () => {
  const route = read("src/app/api/auth/send-code/route.ts");
  assert.match(route, /send-code-recipient-day:/);
  assert.match(route, /send-code-global:/);
});

test("comments reject links", () => {
  assert.equal(containsLink("See you there!"), false);
  assert.equal(containsLink("Can't wait, 7.30 works"), false);
  assert.equal(containsLink("cheap pills at https://spam.example"), true);
  assert.equal(containsLink("visit www.spam.example"), true);
  assert.equal(containsLink("go to cheap-pills.shop now"), true);
});

test("the Worker is served only on its custom domain", () => {
  const deploy = read("scripts/cloudflare/deploy.mjs");
  assert.match(deploy, /workers_dev: false/);
  assert.match(deploy, /preview_urls: false/);
});
