import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { desiredPublishStatus } from "../src/lib/publish-request";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("an explicit publish request never flips the other way", () => {
  assert.equal(desiredPublishStatus("published", { publish: true }), "published");
  assert.equal(desiredPublishStatus("draft", { publish: true }), "published");
  assert.equal(desiredPublishStatus("draft", { publish: false }), "draft");
  assert.equal(desiredPublishStatus("published", { publish: false }), "draft");
});

test("a request with no body keeps the old toggle", () => {
  assert.equal(desiredPublishStatus("published", null), "draft");
  assert.equal(desiredPublishStatus("draft", null), "published");
  assert.equal(desiredPublishStatus("draft", { publish: "yes" }), "published");
});

test("the publish route changes nothing when the event is already in the asked-for state", () => {
  const route = read("src/app/api/events/[eventId]/publish/route.ts");
  assert.match(route, /desiredPublishStatus\(event\.status, await request\.json\(\)\.catch\(\(\) => null\)\)/);
  assert.match(route, /if \(newStatus === event\.status\) \{[\s\S]*?return NextResponse\.json\(current\)/);
});

test("both publish buttons send the state they show", () => {
  assert.match(read("src/components/events/builder/screens/ReviewScreen.tsx"), /JSON\.stringify\(\{ publish: true \}\)/);
  const button = read("src/components/dashboard/PublishEventButton.tsx");
  assert.match(button, /JSON\.stringify\(\{ publish: !isPublished \}\)/);
  // Unpublishing asks first.
  assert.match(button, /Unpublish this event\?/);
  assert.match(button, /Guests' links will stop working until you publish again\./);
});

test("on a draft, the guest list offers Publish and send instead of a Send invites that would fail", () => {
  const page = read("src/app/(dashboard)/events/[eventId]/guests/page.tsx");
  assert.match(page, /hasUnsent && isDraft && \(\s*<PublishEventButton/);
  assert.match(page, /hasUnsent && !isDraft && \(\s*<Button onClick=\{handleSendInvites\}/);
});
