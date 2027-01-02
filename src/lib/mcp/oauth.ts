/**
 * OAuth 2.1 for AI assistants (Claude, ChatGPT, any MCP client).
 *
 * - Clients register themselves (RFC 7591) and are public: no client secret, PKCE S256 required.
 * - A host approves a client on /oauth/authorize while signed in to SealSend.
 * - Codes, access tokens and refresh tokens are random and stored only as SHA-256 hashes.
 * - Refresh tokens rotate on every use. Revoking a grant on Settings > AI assistants ends access.
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { query, queryOne } from "@/lib/db/client";
import { SQL_NOW, sqlNowPlus } from "@/lib/db/sqlite-dialect";
import type { AuthUser } from "@/lib/auth/types";

export const ACCESS_TOKEN_SECONDS = 60 * 60;
const ACCESS_TOKEN_LIFETIME = "+1 hours";
const REFRESH_TOKEN_LIFETIME = "+90 days";
const CODE_LIFETIME = "+10 minutes";
export const MCP_SCOPE = "sealsend";

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

function newSecret(prefix: string): string {
  return `${prefix}_${randomBytes(32).toString("base64url")}`;
}

/** The public origin, e.g. https://sealsend.app. Tokens are only valid for this resource. */
export function siteOrigin(request?: Request): string {
  const configured = process.env.NEXT_PUBLIC_SITE_URL;
  if (configured) return configured.replace(/\/+$/, "");
  return request ? new URL(request.url).origin : "http://localhost:3000";
}

export function mcpResourceUrl(request?: Request, path: "/api/mcp" | "/mcp" = "/api/mcp"): string {
  return `${siteOrigin(request)}${path}`;
}

// ---------- Clients ----------

export interface OAuthClient {
  client_id: string;
  client_name: string;
  redirect_uris: string[];
}

/** https anywhere, or http only on this machine (desktop MCP clients use a local callback). */
export function isAllowedRedirectUri(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.hash || url.username || url.password) return false;
  if (url.protocol === "https:") return true;
  if (url.protocol === "http:") return ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return false;
}

export type RegistrationResult =
  | { ok: true; client: OAuthClient }
  | { ok: false; error: string; description: string };

export async function registerClient(input: unknown): Promise<RegistrationResult> {
  const body = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  const uris = Array.isArray(body.redirect_uris) ? body.redirect_uris : [];
  if (uris.length === 0 || uris.length > 10 || !uris.every((uri) => typeof uri === "string" && uri.length <= 2000 && isAllowedRedirectUri(uri))) {
    return { ok: false, error: "invalid_redirect_uri", description: "redirect_uris must be 1-10 https URLs (or http on localhost)." };
  }
  const method = body.token_endpoint_auth_method;
  if (method !== undefined && method !== "none") {
    return { ok: false, error: "invalid_client_metadata", description: "Only public clients (token_endpoint_auth_method: none) are supported." };
  }
  const rawName = typeof body.client_name === "string" ? body.client_name.trim() : "";
  const client: OAuthClient = {
    client_id: randomUUID(),
    client_name: (rawName || "AI assistant").slice(0, 100),
    redirect_uris: uris as string[],
  };
  await query(
    "INSERT INTO oauth_clients (client_id, client_name, redirect_uris) VALUES ($1, $2, $3)",
    [client.client_id, client.client_name, JSON.stringify(client.redirect_uris)],
  );
  return { ok: true, client };
}

export async function getClient(clientId: string): Promise<OAuthClient | null> {
  if (!/^[0-9a-f-]{36}$/i.test(clientId)) return null;
  const row = await queryOne<{ client_id: string; client_name: string; redirect_uris: string }>(
    "SELECT client_id, client_name, redirect_uris FROM oauth_clients WHERE client_id = $1",
    [clientId],
  );
  if (!row) return null;
  let uris: string[] = [];
  try {
    const parsed = JSON.parse(row.redirect_uris);
    if (Array.isArray(parsed)) uris = parsed.filter((uri): uri is string => typeof uri === "string");
  } catch {
    uris = [];
  }
  return { client_id: row.client_id, client_name: row.client_name, redirect_uris: uris };
}

// ---------- Authorization requests ----------

export interface AuthorizeRequest {
  client: OAuthClient;
  redirectUri: string;
  state: string | null;
  codeChallenge: string;
  resource: string | null;
}

export type AuthorizeCheck =
  | { ok: true; request: AuthorizeRequest }
  /** Shown on the page: the redirect URI can't be trusted, so nothing is sent back to the client. */
  | { ok: false; redirect: false; message: string }
  /** Sent back to the client's redirect URI as an OAuth error. */
  | { ok: false; redirect: true; redirectUri: string; state: string | null; error: string; description: string };

export async function checkAuthorizeRequest(params: URLSearchParams | Record<string, string | undefined>): Promise<AuthorizeCheck> {
  const get = (key: string) => (params instanceof URLSearchParams ? params.get(key) : params[key]) ?? null;
  const clientId = get("client_id");
  const client = clientId ? await getClient(clientId) : null;
  if (!client) return { ok: false, redirect: false, message: "This app isn't registered with SealSend. Try connecting again from your AI app." };
  const redirectUri = get("redirect_uri") ?? (client.redirect_uris.length === 1 ? client.redirect_uris[0] : null);
  if (!redirectUri || !client.redirect_uris.includes(redirectUri)) {
    return { ok: false, redirect: false, message: "The return address for this app doesn't match. Try connecting again from your AI app." };
  }
  const state = get("state");
  const fail = (error: string, description: string): AuthorizeCheck => ({ ok: false, redirect: true, redirectUri, state, error, description });
  if (get("response_type") !== "code") return fail("unsupported_response_type", "response_type must be code");
  const codeChallenge = get("code_challenge");
  if (!codeChallenge || !/^[A-Za-z0-9_-]{43,128}$/.test(codeChallenge)) return fail("invalid_request", "A PKCE code_challenge is required");
  if (get("code_challenge_method") !== "S256") return fail("invalid_request", "code_challenge_method must be S256");
  const resource = get("resource");
  return { ok: true, request: { client, redirectUri, state, codeChallenge, resource } };
}

export function redirectWith(redirectUri: string, values: Record<string, string | null>): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(values)) if (value !== null) url.searchParams.set(key, value);
  return url.toString();
}

export async function createAuthorizationCode(request: AuthorizeRequest, userId: string): Promise<string> {
  const code = newSecret("ssc");
  await query(
    `INSERT INTO oauth_codes (code_hash, client_id, user_id, redirect_uri, code_challenge, resource, expires_at)
     VALUES ($1, $2, $3, $4, $5, $6, ${sqlNowPlus(CODE_LIFETIME)})`,
    [sha256(code), request.client.client_id, userId, request.redirectUri, request.codeChallenge, request.resource],
  );
  return code;
}

// ---------- Tokens ----------

export interface TokenResponse {
  access_token: string;
  token_type: "Bearer";
  expires_in: number;
  refresh_token: string;
  scope: string;
}

export type TokenResult = { ok: true; tokens: TokenResponse } | { ok: false; error: string; description: string };

function pkceMatches(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) return false;
  return createHash("sha256").update(verifier).digest("base64url") === challenge;
}

async function issueGrant(clientId: string, userId: string): Promise<TokenResponse> {
  const accessToken = newSecret("ssa");
  const refreshToken = newSecret("ssr");
  await query(
    `INSERT INTO oauth_grants (id, client_id, user_id, access_token_hash, access_expires_at, refresh_token_hash, refresh_expires_at)
     VALUES ($1, $2, $3, $4, ${sqlNowPlus(ACCESS_TOKEN_LIFETIME)}, $5, ${sqlNowPlus(REFRESH_TOKEN_LIFETIME)})`,
    [randomUUID(), clientId, userId, sha256(accessToken), sha256(refreshToken)],
  );
  return { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refreshToken, scope: MCP_SCOPE };
}

export async function exchangeAuthorizationCode(input: { code: string; clientId: string; redirectUri: string | null; codeVerifier: string }): Promise<TokenResult> {
  // Deleting the row claims the code, so a code works once even under concurrent requests.
  const row = await queryOne<{ client_id: string; user_id: string; redirect_uri: string; code_challenge: string; expired: number }>(
    `DELETE FROM oauth_codes WHERE code_hash = $1
     RETURNING client_id, user_id, redirect_uri, code_challenge, (expires_at <= ${SQL_NOW}) AS expired`,
    [sha256(input.code)],
  );
  const invalid: TokenResult = { ok: false, error: "invalid_grant", description: "The code is invalid, expired or already used." };
  if (!row || row.expired || row.client_id !== input.clientId) return invalid;
  if (input.redirectUri !== null && input.redirectUri !== row.redirect_uri) return invalid;
  if (!pkceMatches(input.codeVerifier, row.code_challenge)) return { ok: false, error: "invalid_grant", description: "PKCE verification failed." };
  return { ok: true, tokens: await issueGrant(row.client_id, row.user_id) };
}

export async function refreshGrant(input: { refreshToken: string; clientId: string }): Promise<TokenResult> {
  const accessToken = newSecret("ssa");
  const refreshToken = newSecret("ssr");
  // Rotating in one statement means a stolen, already-used refresh token stops working.
  const row = await queryOne<{ id: string }>(
    `UPDATE oauth_grants
     SET access_token_hash = $1, access_expires_at = ${sqlNowPlus(ACCESS_TOKEN_LIFETIME)},
         refresh_token_hash = $2, refresh_expires_at = ${sqlNowPlus(REFRESH_TOKEN_LIFETIME)}
     WHERE refresh_token_hash = $3 AND client_id = $4 AND refresh_expires_at > ${SQL_NOW}
     RETURNING id`,
    [sha256(accessToken), sha256(refreshToken), sha256(input.refreshToken), input.clientId],
  );
  if (!row) return { ok: false, error: "invalid_grant", description: "The refresh token is invalid or expired." };
  return { ok: true, tokens: { access_token: accessToken, token_type: "Bearer", expires_in: ACCESS_TOKEN_SECONDS, refresh_token: refreshToken, scope: MCP_SCOPE } };
}

export function bearerToken(header: string | null): string | null {
  const match = header?.match(/^Bearer\s+(ssa_[A-Za-z0-9_-]{43})$/);
  return match ? match[1] : null;
}

/** The SealSend host an access token belongs to, or null when it is unknown, expired or revoked. */
export async function userForAccessToken(token: string): Promise<{ user: AuthUser; grantId: string } | null> {
  const row = await queryOne<{ grant_id: string; user_id: string; email: string; name: string | null; stale: number }>(
    `SELECT g.id AS grant_id, g.user_id, a.email, a.name,
            (g.last_used_at IS NULL OR g.last_used_at < ${sqlNowPlus("-5 minutes")}) AS stale
     FROM oauth_grants g JOIN admin_users a ON a.id = g.user_id
     WHERE g.access_token_hash = $1 AND g.access_expires_at > ${SQL_NOW}`,
    [sha256(token)],
  );
  if (!row) return null;
  if (row.stale) await query(`UPDATE oauth_grants SET last_used_at = ${SQL_NOW} WHERE id = $1`, [row.grant_id]);
  return {
    grantId: row.grant_id,
    user: { id: row.user_id, email: row.email, phone: null, role: "admin", name: row.name ?? undefined },
  };
}

// ---------- Connected assistants (Settings > AI assistants) ----------

export interface ConnectedAssistant {
  id: string;
  clientName: string;
  connectedAt: string;
  lastUsedAt: string | null;
}

export async function listConnectedAssistants(userId: string): Promise<ConnectedAssistant[]> {
  const rows = await query<{ id: string; client_name: string; created_at: Date | string; last_used_at: Date | string | null }>(
    `SELECT g.id, c.client_name, g.created_at, g.last_used_at
     FROM oauth_grants g JOIN oauth_clients c ON c.client_id = g.client_id
     WHERE g.user_id = $1 AND g.refresh_expires_at > ${SQL_NOW}
     ORDER BY g.created_at DESC`,
    [userId],
  );
  return rows.map((row) => ({
    id: row.id,
    clientName: row.client_name,
    connectedAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
    lastUsedAt: row.last_used_at instanceof Date ? row.last_used_at.toISOString() : row.last_used_at,
  }));
}

export async function revokeConnectedAssistant(userId: string, grantId: string): Promise<boolean> {
  const row = await queryOne<{ id: string }>("DELETE FROM oauth_grants WHERE id = $1 AND user_id = $2 RETURNING id", [grantId, userId]);
  return !!row;
}

/** Cron housekeeping: drop expired codes and grants. */
export async function deleteExpiredOAuthRows(): Promise<void> {
  await query(`DELETE FROM oauth_codes WHERE expires_at <= ${SQL_NOW}`);
  await query(`DELETE FROM oauth_grants WHERE refresh_expires_at <= ${SQL_NOW}`);
}
