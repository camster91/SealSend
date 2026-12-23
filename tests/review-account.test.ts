import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

process.env.SQLITE_PATH = ":memory:";
process.env.SESSION_SECRET ??= "test-session-secret-that-is-long-enough-123";
process.env.NEXT_PUBLIC_SITE_URL = "https://sealsend.test";

const { exec, query, queryOne } = await import("../src/lib/db/client");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));
const { makeReviewAccount, removeExpiredReviewAccount, removeReviewAccount, reviewAccountView } = await import("../src/lib/review-account");
const { REVIEW_EMAIL, REVIEW_USER_ID } = await import("../src/lib/review-user");
const { withMobileContext } = await import("../src/lib/auth/mobile-context");
const { callTool } = await import("../src/lib/mcp/server");
const { MCP_TOOLS, inputSchema } = await import("../src/lib/mcp/tools");
const login = await import("../src/app/api/auth/login-password/route");
const changePassword = await import("../src/app/api/auth/change-password/route");
const directories = await import("../src/app/api/account/app-directories/route");
const challenge = await import("../src/app/api/openai-challenge/route");
const { sendEmail } = await import("../src/lib/email");
const { isReservedAccountEmail } = await import("../src/lib/auth/verified-account");

const reviewer = { id: REVIEW_USER_ID, email: REVIEW_EMAIL, phone: null, role: "admin" as const };
/** Signs in the way the app does (no browser cookies in a unit test), without tripping the 3-tries limit. */
const signIn = async (password: string) => {
  await query("DELETE FROM rate_limit_attempts");
  return withMobileContext({ user: null, sessionToken: null } as never, () => login.POST(new NextRequest("https://sealsend.test/api/auth/login-password", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email: REVIEW_EMAIL, password }),
  })));
};
const tool = async (name: string, args: Record<string, unknown> = {}) => {
  const result = await callTool(reviewer, name, args, "https://sealsend.test", "directory");
  assert.ok(!result.isError, `${name}: ${result.content[0].text}`);
  const text = result.content[0].text ?? "";
  try { return JSON.parse(text); } catch { return text; }
};

test("the reviewers' account signs in with its password and every read tool works on its sample data", async () => {
  const { password, email } = await makeReviewAccount();
  assert.equal(email, REVIEW_EMAIL);
  assert.ok(password.length >= 20);
  const stored = await queryOne<{ password: string; is_platform_owner: number }>("SELECT password, is_platform_owner FROM admin_users WHERE id = $1", [REVIEW_USER_ID]);
  assert.ok(!stored!.password.includes(password));
  assert.equal(stored!.is_platform_owner, 0);
  assert.equal((await signIn(password)).status, 200);
  assert.equal((await signIn("not the password")).status, 401);

  const events = await tool("list_events");
  const list = (Array.isArray(events) ? events : events.events) as { id: string; title: string; slug: string }[];
  const eventId = list.find((event) => event.title === "Garden Party")!.id;
  const summary = await tool("get_rsvp_summary", { eventId });
  assert.equal(summary.attendingHeadcount, 5);
  assert.deepEqual(summary.fields.find((field: { fieldName: string }) => field.fieldName === "meal_choice").counts, [{ value: "Chicken", count: 2 }, { value: "Vegetarian", count: 1 }]);

  // Directory reviewers run every tool: none of the reads may fail.
  const [{ id: organizationId }] = (await tool("list_workspaces")).organizations ?? (await tool("list_workspaces"));
  const guestList = await tool("list_guests", { eventId });
  const guestId = (Array.isArray(guestList) ? guestList : guestList.guests)[0].id;
  const known: Record<string, string> = { eventId, organizationId, guestId, slug: list.find((event) => event.id === eventId)!.slug };
  for (const item of MCP_TOOLS.filter((entry) => entry.readOnly && !entry.unlisted)) {
    const required = (inputSchema(item) as { required: string[] }).required;
    if (required.every((name) => name in known)) await tool(item.name, Object.fromEntries(required.map((name) => [name, known[name]])));
  }

  // Beta limits don't stop a reviewer, and made-up guests are never really emailed.
  await tool("create_event", { title: "Reviewer's party", event_date: new Date(Date.now() + 20 * 86_400_000).toISOString(), event_timezone: "America/Toronto" });
  assert.match((await sendEmail({ to: "ana@review.invalid", subject: "Hi", html: "<p>Hi</p>" })).id, /^sample-/);
  assert.equal(isReservedAccountEmail("someone@review.invalid"), true, "nobody can sign up with a sample address");
});

test("the shared password can't be changed", async () => {
  const response = await withMobileContext({ user: reviewer, sessionToken: null }, () => changePassword.POST(new NextRequest("https://sealsend.test/api/auth/change-password", {
    method: "POST", body: JSON.stringify({ currentPassword: "a", newPassword: "b" }),
  })));
  assert.equal(response.status, 403);
});

test("a new password ends the old one, and the account stops after 90 days", async () => {
  const first = await makeReviewAccount();
  const second = await makeReviewAccount();
  assert.equal((await signIn(first.password)).status, 401);
  assert.equal((await query("SELECT id FROM events WHERE user_id = $1", [REVIEW_USER_ID])).length, 2, "the sample events start over");

  await query("UPDATE admin_users SET created_at = $2 WHERE id = $1", [REVIEW_USER_ID, new Date(Date.now() - 91 * 86_400_000)]);
  assert.equal(await reviewAccountView(), null);
  assert.equal((await signIn(second.password)).status, 401);
  await removeExpiredReviewAccount();
  assert.equal((await query("SELECT id FROM admin_users WHERE id = $1", [REVIEW_USER_ID])).length, 0);
});

test("turning it off removes only the sample host", async () => {
  const other = await queryOne<{ id: string }>("INSERT INTO admin_users (email, password, name) VALUES ('real@example.com', 'x', 'Real') RETURNING id");
  await query("INSERT INTO events (user_id, title, slug) VALUES ($1, 'Real event', 'real-event')", [other!.id]);
  await makeReviewAccount();
  await removeReviewAccount();
  assert.deepEqual((await query<{ title: string }>("SELECT title FROM events")).map((row) => row.title), ["Real event"]);
  assert.equal((await query("SELECT id FROM guests")).length, 0);
  assert.equal((await query("SELECT id FROM organizations WHERE created_by = $1", [REVIEW_USER_ID])).length, 0);
});

test("only the platform owner can make or remove it", async () => {
  const host = await queryOne<{ id: string }>("INSERT INTO admin_users (email, password, name) VALUES ('host@example.com', 'x', 'Host') RETURNING id");
  const as = (handler: () => Promise<Response>) => withMobileContext({ user: { ...reviewer, id: host!.id, email: "host@example.com" }, sessionToken: null }, handler);
  for (const handler of [directories.GET, directories.POST, directories.DELETE]) assert.equal((await as(handler)).status, 404);
  assert.equal(await reviewAccountView(), null);

  await query("UPDATE admin_users SET is_platform_owner = 1 WHERE id = $1", [host!.id]);
  const made = await (await as(directories.POST)).json();
  assert.ok(made.password);
  const seen = await (await as(directories.GET)).text();
  assert.ok(!seen.includes(made.password), "the password is shown only once");
  assert.equal((await as(directories.DELETE)).status, 200);
});

test("OpenAI's domain code is served bare, and only once saved", async () => {
  delete process.env.OPENAI_APPS_DOMAIN_CODE;
  assert.equal(challenge.GET().status, 404);
  process.env.OPENAI_APPS_DOMAIN_CODE = "code-123";
  const response = challenge.GET();
  assert.equal(await response.text(), "code-123");
  assert.match(response.headers.get("content-type") ?? "", /^text\/plain/);
});
