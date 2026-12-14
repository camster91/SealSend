import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("deleting an event uses the shared confirm dialog and shows server errors", () => {
  const button = read("src/components/dashboard/DeleteEventButton.tsx");
  assert.match(button, /useConfirm\(\)/);
  assert.doesNotMatch(button, /fixed inset-0/);
  assert.match(button, /Tip: send your guests an update first if they're expecting this event\./);
  assert.match(button, /if \(!res\.ok\) \{[\s\S]*?setError\([\s\S]*?setIsDeleting\(false\)/);
});

test("invite counts only promise what can be sent", () => {
  const page = read("src/app/(dashboard)/events/[eventId]/page.tsx");
  // Phone-only guests count only when texts can go out, the same check send-invites uses.
  assert.match(page, /isTwilioConfigured\(\) && canUseFeature\(accountPlan, event\.tier as EventTier, 'smsInvites'\)/);
  assert.match(page, /\(smsInvitesEnabled \? event\.uninvited_phone_only_count \?\? 0 : 0\)/);
  assert.match(read("src/app/api/events/[eventId]/send-invites/route.ts"), /isTwilioConfigured\(\) && canUseFeature\(accountPlan, event\.tier as EventTier, "smsInvites"\)/);
  const builder = read("src/components/events/builder/screens/GuestsScreen.tsx");
  assert.match(builder, /guests have no email, so they won't get an invite\./);
});

test("Export CSV shows an error and gives Safari time to start the download", () => {
  const button = read("src/components/responses/ExportCSVButton.tsx");
  assert.match(button, /if \(!res\.ok\) \{\s*setError\(/);
  assert.match(button, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 1000\)/);
  assert.match(button, /role="alert"/);
});

test("small fixes: back links are tap-sized, pasted codes keep their digits, no Copy Email HTML", () => {
  for (const page of ["guests", "responses", "comments", "signups", "analytics"]) {
    const src = read(`src/app/(dashboard)/events/[eventId]/${page}/page.tsx`);
    assert.match(src, /className="mb-2 inline-flex min-h-11 items-center[^"]*"\s*>\s*<ArrowLeft[^>]*\/>\s*Back to event/, page);
  }
  for (const form of ["EnhancedLoginForm", "SignupForm"]) {
    const src = read(`src/components/auth/${form}.tsx`);
    assert.match(src, /setCode\(e\.target\.value\.replace\(\/\\D\/g, ""\)\.slice\(0, 6\)\)/, form);
    assert.doesNotMatch(src, /maxLength=\{6\}/, form);
  }
  assert.doesNotMatch(read("src/components/dashboard/ExportTools.tsx"), /Copy Email HTML/);
});
