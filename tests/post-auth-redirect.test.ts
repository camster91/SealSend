import assert from "node:assert/strict";
import test from "node:test";
import { readFile } from "node:fs/promises";

import {
  authSwitchHref,
  pickedTemplate,
  safeRedirect,
  signupDestination,
  startsEventCreation,
} from "../src/lib/auth/post-auth-redirect";
import { EVENT_TEMPLATES } from "../src/lib/event-templates";

test("a new account goes straight to the event builder", () => {
  assert.equal(signupDestination(null, null), "/events/new");
  assert.equal(signupDestination("", null), "/events/new");
});

test("a picked template survives sign-up", () => {
  assert.equal(signupDestination("/events/new?template=garden-wedding", null), "/events/new?template=garden-wedding");
  assert.equal(signupDestination("/events/new?template=garden-wedding", "pro_annual"), "/events/new?template=garden-wedding");
});

test("a pricing-page plan still lands on the dashboard to continue", () => {
  assert.equal(signupDestination(null, "pro_annual"), "/dashboard?plan=pro_annual");
  assert.equal(signupDestination(null, "a&b"), "/dashboard?plan=a%26b");
});

test("only same-site pages outside the sign-in screens are followed", () => {
  for (const bad of ["https://evil.example/x", "//evil.example", "/\\evil.example", "javascript:alert(1)", "/login", "/signup?redirect=/x", "/callback/x", "events/new"]) {
    assert.equal(safeRedirect(bad), null, bad);
    assert.equal(signupDestination(bad, null), "/events/new", bad);
  }
  assert.equal(safeRedirect("/invite/abc?x=1"), "/invite/abc?x=1");
});

test("switching between sign-in and sign-up keeps where the visitor was going", () => {
  assert.equal(authSwitchHref("/signup", {}), "/signup");
  assert.equal(authSwitchHref("/login", { plan: "pro_annual" }), "/login?plan=pro_annual");
  const href = authSwitchHref("/signup", { redirect: "/events/new?template=bold-birthday", source: "social" });
  const url = new URL(href, "https://sealsend.app");
  assert.equal(url.pathname, "/signup");
  assert.equal(url.searchParams.get("redirect"), "/events/new?template=bold-birthday");
  assert.equal(url.searchParams.get("source"), "social");
  assert.equal(authSwitchHref("/signup", { redirect: "https://evil.example" }), "/signup");
});

test("the sign-in screens recognise a trip into the builder and the style picked", () => {
  assert.equal(startsEventCreation("/events/new"), true);
  assert.equal(startsEventCreation("/events/new?template=garden-wedding"), true);
  assert.equal(startsEventCreation("/dashboard"), false);
  assert.equal(startsEventCreation("/events/new-thing"), false);
  assert.equal(pickedTemplate("/events/new?template=garden-wedding")?.name, "Garden Wedding");
  assert.equal(pickedTemplate("/events/new?template=nope"), undefined);
  assert.equal(pickedTemplate("/dashboard?template=garden-wedding"), undefined);
});

test("every homepage example and its Use this style link point at a real template", async () => {
  const source = await readFile("src/components/marketing/InvitationPlayground.tsx", "utf8");
  const ids = [...source.matchAll(/templateId: "([^"]+)"/g)].map((match) => match[1]);
  assert.ok(ids.length >= 3, "expected the homepage examples");
  const known = new Set(EVENT_TEMPLATES.map((template) => template.id));
  for (const id of ids) assert.ok(known.has(id), `${id} is not in EVENT_TEMPLATES`);
});
