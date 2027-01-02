import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// One in-memory SQLite database shared through src/lib/db/client.ts.
process.env.SQLITE_PATH = ":memory:";
process.env.SESSION_SECRET ??= "test-session-secret-that-is-long-enough-123";
process.env.NEXT_PUBLIC_SITE_URL = "https://sealsend.test";

const { exec, queryOne } = await import("../src/lib/db/client");
await exec(readFileSync("src/lib/db/schema.sql", "utf8"));
const oauth = await import("../src/lib/mcp/oauth");
const { MCP_TOOLS, inputSchema, pathParams, wrapsBody } = await import("../src/lib/mcp/tools");
const { handleRpc, buildToolRequest } = await import("../src/lib/mcp/server");
const mcpRoute = await import("../src/app/api/mcp/route");

const verifier = () => randomBytes(32).toString("base64url");
const challengeFor = (value: string) => createHash("sha256").update(value).digest("base64url");

async function makeHost(email: string) {
  return (await queryOne<{ id: string }>("INSERT INTO admin_users (email, password, name) VALUES ($1, 'x', 'Test Host') RETURNING id", [email]))!.id;
}

async function connect(hostId: string) {
  const registered = await oauth.registerClient({ client_name: "Claude", redirect_uris: ["https://claude.ai/api/mcp/auth_callback"] });
  assert.ok(registered.ok);
  const codeVerifier = verifier();
  const check = await oauth.checkAuthorizeRequest(new URLSearchParams({
    response_type: "code",
    client_id: registered.client.client_id,
    redirect_uri: "https://claude.ai/api/mcp/auth_callback",
    code_challenge: challengeFor(codeVerifier),
    code_challenge_method: "S256",
    state: "xyz",
  }));
  assert.ok(check.ok);
  const code = await oauth.createAuthorizationCode(check.request, hostId);
  return { client: registered.client, code, codeVerifier };
}

// ---------- Coverage: every host feature has a tool ----------

/** Routes that are not host features an AI should drive (sign-in, guest-facing pages, ops, plumbing). */
const NOT_TOOLS = [
  /^auth\//, /^oauth\//, /^mcp$/, /^mobile\//, /^cron\//, /^webhooks\//, /^operations\//, /^monitoring\//, /^health$/,
  /^uploads\//, /^unsubscribe\//, /^beta\//, /^waitlist$/,
  /^rsvp\//, /^signups\//, /^social\//, /^comments\//, /^guest-qr\//, /^client-shares\//, // guest/client-facing pages
  /^account\/app-directories$/, /^openai-challenge$/, // the platform owner's directory listing page
  /^ai\/chat$/, // the website's built-in assistant; the AI client is the assistant here
  /^ai\/event-draft\/\[generationId\]\/outcome$/, // website analytics for its own AI drafts
];

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

test("every host API route and method has an MCP tool", () => {
  const covered = new Set(MCP_TOOLS.map((tool) => `${tool.method} ${tool.path.replace(/\{([A-Za-z]+)\}/g, "[$1]")}`));
  const missing: string[] = [];
  for (const file of routeFiles("src/app/api")) {
    const path = relative("src/app/api", file).replace(/\/route\.ts$/, "").replaceAll("\\", "/");
    if (NOT_TOOLS.some((pattern) => pattern.test(path))) continue;
    const source = readFileSync(file, "utf8");
    for (const [, method] of source.matchAll(/export (?:async )?function (GET|POST|PUT|PATCH|DELETE)\b/g)) {
      if (!covered.has(`${method} ${path}`)) missing.push(`${method} ${path}`);
    }
  }
  assert.deepEqual(missing, [], `Add these to src/lib/mcp/tools.ts (or to NOT_TOOLS here if they aren't host features): ${missing.join(", ")}`);
});

test("tool definitions are valid MCP tools", () => {
  const names = new Set<string>();
  for (const tool of MCP_TOOLS) {
    assert.match(tool.name, /^[a-z][a-z0-9_]{1,63}$/, tool.name);
    assert.ok(!names.has(tool.name), `duplicate tool ${tool.name}`);
    names.add(tool.name);
    assert.ok(tool.description.length > 10, `${tool.name} needs a description`);
    const schema = inputSchema(tool) as { type: string; properties: Record<string, unknown>; required: string[] };
    assert.equal(schema.type, "object", tool.name);
    for (const param of pathParams(tool.path)) {
      assert.ok(schema.required.includes(param), `${tool.name} must require ${param}`);
    }
    if (tool.body && !wrapsBody(tool)) {
      const bodyKeys = Object.keys((inputSchema({ ...tool, path: "x" }) as { properties: Record<string, unknown> }).properties);
      for (const param of pathParams(tool.path)) assert.ok(!bodyKeys.includes(param), `${tool.name}: body field ${param} clashes with the path`);
    }
    JSON.stringify(schema); // serialisable
  }
  assert.ok(MCP_TOOLS.length >= 100);
});

test("tool calls become the same API requests the website makes", async () => {
  const find = (name: string) => MCP_TOOLS.find((tool) => tool.name === name)!;
  const eventId = "11111111-1111-4111-8111-111111111111";

  const updateGuest = buildToolRequest(find("update_guest"), { eventId, guestId: "22222222-2222-4222-8222-222222222222", name: "Ana" }, "https://sealsend.test");
  assert.ok(!("error" in updateGuest));
  assert.equal(updateGuest.method, "PATCH");
  assert.equal(new URL(updateGuest.url).pathname, `/api/events/${eventId}/guests/22222222-2222-4222-8222-222222222222`);
  assert.deepEqual(await updateGuest.json(), { name: "Ana" });

  const bulk = buildToolRequest(find("add_guests"), { eventId, body: [{ name: "A" }, { name: "B" }] }, "https://sealsend.test");
  assert.ok(!("error" in bulk));
  assert.deepEqual(await bulk.json(), [{ name: "A" }, { name: "B" }]);

  const csv = buildToolRequest(find("list_guests"), { eventId, format: "csv", limit: 10 }, "https://sealsend.test");
  assert.ok(!("error" in csv));
  assert.equal(new URL(csv.url).searchParams.get("format"), "csv");
  assert.equal(new URL(csv.url).searchParams.get("limit"), "10");

  const pro = buildToolRequest(find("start_pro_subscription"), {}, "https://sealsend.test");
  assert.ok(!("error" in pro));
  assert.deepEqual(await pro.json(), { plan: "pro_annual" });

  assert.ok("error" in buildToolRequest(find("get_event"), {}, "https://sealsend.test"));
  assert.ok("error" in buildToolRequest(find("get_event"), { eventId: "../../account/deletion" }, "https://sealsend.test"));
  assert.ok("error" in buildToolRequest(find("upload_file"), { base64: "not base64!", contentType: "image/png" }, "https://sealsend.test"));
});

// ---------- OAuth ----------

test("client registration accepts https and localhost callbacks only", async () => {
  assert.equal(oauth.isAllowedRedirectUri("https://claude.ai/api/mcp/auth_callback"), true);
  assert.equal(oauth.isAllowedRedirectUri("http://localhost:6274/callback"), true);
  assert.equal(oauth.isAllowedRedirectUri("http://evil.example/callback"), false);
  assert.equal(oauth.isAllowedRedirectUri("javascript:alert(1)"), false);
  assert.equal((await oauth.registerClient({ redirect_uris: [] })).ok, false);
  assert.equal((await oauth.registerClient({ redirect_uris: ["https://a.example/cb"], token_endpoint_auth_method: "client_secret_basic" })).ok, false);
});

test("authorize requests need a registered redirect URI and PKCE S256", async () => {
  const registered = await oauth.registerClient({ client_name: "ChatGPT", redirect_uris: ["https://chatgpt.com/connector_platform_oauth_redirect"] });
  assert.ok(registered.ok);
  const base = { response_type: "code", client_id: registered.client.client_id, redirect_uri: "https://chatgpt.com/connector_platform_oauth_redirect", code_challenge: challengeFor(verifier()), code_challenge_method: "S256" };
  assert.equal((await oauth.checkAuthorizeRequest(new URLSearchParams(base))).ok, true);
  const wrongUri = await oauth.checkAuthorizeRequest(new URLSearchParams({ ...base, redirect_uri: "https://evil.example/cb" }));
  assert.ok(!wrongUri.ok && !wrongUri.redirect, "an unregistered redirect URI is never redirected to");
  const plain = await oauth.checkAuthorizeRequest(new URLSearchParams({ ...base, code_challenge_method: "plain" }));
  assert.ok(!plain.ok && plain.redirect && plain.error === "invalid_request");
});

test("codes work once with the right PKCE verifier, and refresh tokens rotate", async () => {
  const hostId = await makeHost("oauth@example.com");
  const { client, code, codeVerifier } = await connect(hostId);

  const wrong = await oauth.exchangeAuthorizationCode({ code, clientId: client.client_id, redirectUri: null, codeVerifier: verifier() });
  assert.equal(wrong.ok, false);
  // A failed attempt still burns the code.
  const after = await oauth.exchangeAuthorizationCode({ code, clientId: client.client_id, redirectUri: null, codeVerifier });
  assert.equal(after.ok, false);

  const second = await connect(hostId);
  const tokens = await oauth.exchangeAuthorizationCode({ code: second.code, clientId: second.client.client_id, redirectUri: "https://claude.ai/api/mcp/auth_callback", codeVerifier: second.codeVerifier });
  assert.ok(tokens.ok);
  assert.match(tokens.tokens.access_token, /^ssa_/);
  const identity = await oauth.userForAccessToken(tokens.tokens.access_token);
  assert.equal(identity?.user.id, hostId);
  assert.equal(identity?.user.role, "admin");

  const refreshed = await oauth.refreshGrant({ refreshToken: tokens.tokens.refresh_token, clientId: second.client.client_id });
  assert.ok(refreshed.ok);
  assert.equal(await oauth.userForAccessToken(tokens.tokens.access_token), null, "the old access token stops working");
  assert.equal((await oauth.refreshGrant({ refreshToken: tokens.tokens.refresh_token, clientId: second.client.client_id })).ok, false, "a used refresh token can't be replayed");
  assert.equal((await oauth.userForAccessToken(refreshed.tokens.access_token))?.user.id, hostId);

  const [assistant] = await oauth.listConnectedAssistants(hostId);
  assert.equal(assistant.clientName, "Claude");
  assert.equal(await oauth.revokeConnectedAssistant(hostId, assistant.id), true);
  assert.equal(await oauth.userForAccessToken(refreshed.tokens.access_token), null, "disconnecting ends access at once");
});

test("claiming an unverified account by email code disconnects the previous holder's AI assistants", async () => {
  const { claimAccountByCode } = await import("../src/lib/auth/verified-account");
  const hostId = await makeHost("unverified@example.com");
  const { client, code, codeVerifier } = await connect(hostId);
  const tokens = await oauth.exchangeAuthorizationCode({ code, clientId: client.client_id, redirectUri: null, codeVerifier });
  assert.ok(tokens.ok);
  const pending = await connect(hostId);
  await claimAccountByCode(hostId);
  assert.equal(await oauth.userForAccessToken(tokens.tokens.access_token), null);
  assert.equal((await oauth.refreshGrant({ refreshToken: tokens.tokens.refresh_token, clientId: client.client_id })).ok, false);
  assert.equal((await oauth.exchangeAuthorizationCode({ code: pending.code, clientId: pending.client.client_id, redirectUri: null, codeVerifier: pending.codeVerifier })).ok, false);
});

// ---------- MCP ----------

async function tokenFor(email: string) {
  const hostId = await makeHost(email);
  const { client, code, codeVerifier } = await connect(hostId);
  const tokens = await oauth.exchangeAuthorizationCode({ code, clientId: client.client_id, redirectUri: null, codeVerifier });
  assert.ok(tokens.ok);
  return { hostId, token: tokens.tokens.access_token };
}

async function rpc(token: string | null, body: unknown) {
  const request = new Request("https://sealsend.test/api/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
  return mcpRoute.POST(request);
}

test("the MCP endpoint asks for OAuth sign-in without a valid token", async () => {
  const response = await rpc(null, { jsonrpc: "2.0", id: 1, method: "tools/list" });
  assert.equal(response.status, 401);
  assert.match(response.headers.get("www-authenticate") ?? "", /resource_metadata="https:\/\/sealsend\.test\/\.well-known\/oauth-protected-resource"/);
  assert.equal((await rpc("ssa_" + "a".repeat(43), { jsonrpc: "2.0", id: 1, method: "tools/list" })).status, 401);
});

test("an AI assistant can run a whole event through MCP", async () => {
  const { token } = await tokenFor("mcp-host@example.com");
  const init = await (await rpc(token, { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } } })).json();
  assert.equal(init.result.protocolVersion, "2025-06-18");
  assert.equal(init.result.serverInfo.name, "sealsend");
  assert.equal((await rpc(token, { jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);

  const list = await (await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/list" })).json();
  assert.equal(list.result.tools.length, MCP_TOOLS.length);

  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const reply = await (await rpc(token, { jsonrpc: "2.0", id: name, method: "tools/call", params: { name, arguments: args } })).json();
    const text = reply.result.content[0].text as string;
    assert.ok(!reply.result.isError, `${name} failed: ${text}`);
    try { return JSON.parse(text); } catch { return text; }
  };

  const eventDate = new Date(Date.now() + 30 * 86_400_000).toISOString();
  const created = await call("create_event", { title: "Ana's 30th", event_date: eventDate, event_timezone: "America/Toronto", location_name: "The Loft" });
  const eventId = created.id ?? created.event?.id;
  assert.ok(eventId, `create_event returned ${JSON.stringify(created)}`);

  const fetched = await call("get_event", { eventId });
  assert.equal((fetched.event ?? fetched).title, "Ana's 30th");
  await call("update_event", { eventId, location_name: "The Rooftop" });
  assert.equal(((await call("get_event", { eventId })).event ?? (await call("get_event", { eventId }))).location_name, "The Rooftop");

  await call("add_guest", { eventId, name: "Ben", email: "ben@example.com" });
  await call("add_guests", { eventId, body: [{ name: "Cara", email: "cara@example.com" }, { name: "Dev", email: "dev@example.com" }] });
  const guestList = await call("list_guests", { eventId });
  const guestsArray = Array.isArray(guestList) ? guestList : guestList.guests;
  assert.equal(guestsArray.length, 3);

  await call("get_rsvp_summary", { eventId });
  const events = await call("list_events");
  assert.ok(JSON.stringify(events).includes(eventId));

  // Another host's token can't see this event.
  const other = await tokenFor("someone-else@example.com");
  const denied = await (await rpc(other.token, { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "get_event", arguments: { eventId } } })).json();
  assert.equal(denied.result.isError, true);

  const unknown = await (await rpc(token, { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "nope", arguments: {} } })).json();
  assert.equal(unknown.error.code, -32602);
});

test("the directory address leaves out what the app directories don't allow", async () => {
  const { token } = await tokenFor("directory-host@example.com");
  const directoryRoute = await import("../src/app/mcp/route");
  const ask = async (body: unknown, bearer: string | null = token) => directoryRoute.POST(new Request("https://sealsend.test/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify(body),
  }));
  const { result } = await (await ask({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json();
  const tools = new Map<string, { title: string; annotations: Record<string, boolean> }>(result.tools.map((tool: { name: string }) => [tool.name, tool]));
  for (const name of ["create_event", "add_guests", "send_invitations", "get_rsvp_summary", "check_in_guest"]) assert.ok(tools.has(name), name);
  for (const name of tools.keys()) assert.doesNotMatch(name, /buy|checkout|billing_portal|provider|cover|webhook|account_/, name);
  for (const tool of tools.values()) assert.ok(tool.title && typeof tool.annotations.readOnlyHint === "boolean" && typeof tool.annotations.destructiveHint === "boolean");

  // Messages reach people and can't be taken back.
  for (const name of ["send_invitations", "send_reminders", "send_announcement", "invite_cohost"]) {
    assert.partialDeepStrictEqual(tools.get(name)!.annotations, { openWorldHint: true, destructiveHint: true, readOnlyHint: false });
  }
  const { result: hello } = await (await ask({ jsonrpc: "2.0", id: 2, method: "initialize", params: {} })).json();
  assert.doesNotMatch(hello.instructions, /buy_|checkout/);

  // Hidden tools can't be called by name either.
  const { error } = await (await ask({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "buy_event_pass", arguments: {} } })).json();
  assert.equal(error.code, -32602);

  const refused = await ask({ jsonrpc: "2.0", id: 4, method: "tools/list" }, null);
  assert.match(refused.headers.get("www-authenticate") ?? "", /oauth-protected-resource\/mcp"/);
  const { GET: metadata } = await import("../src/app/api/oauth/resource-metadata/route");
  assert.equal((await (await metadata(new Request("https://sealsend.test/api/oauth/resource-metadata?for=directory"))).json()).resource, "https://sealsend.test/mcp");
  assert.equal((await (await metadata(new Request("https://sealsend.test/api/oauth/resource-metadata"))).json()).resource, "https://sealsend.test/api/mcp");
});

test("JSON-RPC errors follow the spec", async () => {
  const user = { id: "x", email: "x@example.com", phone: null, role: "admin" as const };
  assert.equal((await handleRpc({ jsonrpc: "2.0", id: 1, method: "nope" }, user, "https://sealsend.test"))?.["error" as never]?.["code" as never], -32601);
  assert.equal((await handleRpc({ id: 1 }, user, "https://sealsend.test"))?.["error" as never]?.["code" as never], -32600);
  assert.deepEqual(await handleRpc({ jsonrpc: "2.0", id: 3, method: "ping" }, user, "https://sealsend.test"), { jsonrpc: "2.0", id: 3, result: {} });
});
