import { NextResponse } from "next/server";
import { exchangeAuthorizationCode, refreshGrant } from "@/lib/mcp/oauth";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const headers = { "Cache-Control": "no-store", Pragma: "no-cache", "Access-Control-Allow-Origin": "*" };

function oauthError(error: string, description: string, status = 400) {
  return NextResponse.json({ error, error_description: description }, { status, headers });
}

async function readParams(request: Request): Promise<Record<string, string>> {
  const type = request.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") return {};
    return Object.fromEntries(Object.entries(body).filter(([, value]) => typeof value === "string")) as Record<string, string>;
  }
  const text = await request.text().catch(() => "");
  return Object.fromEntries(new URLSearchParams(text));
}

/** OAuth token endpoint: authorization_code (PKCE) and refresh_token grants for public clients. */
export async function POST(request: Request) {
  const limited = await rateLimit(`oauth-token:${getClientIp(request)}`, { max: 60, windowSeconds: 600 });
  if (!limited.success) return oauthError("slow_down", "Too many token requests. Try again later.", 429);

  const params = await readParams(request);
  const clientId = params.client_id;
  if (!clientId) return oauthError("invalid_client", "client_id is required", 401);

  if (params.grant_type === "authorization_code") {
    if (!params.code || !params.code_verifier) return oauthError("invalid_request", "code and code_verifier are required");
    const result = await exchangeAuthorizationCode({
      code: params.code,
      clientId,
      redirectUri: params.redirect_uri ?? null,
      codeVerifier: params.code_verifier,
    });
    return result.ok ? NextResponse.json(result.tokens, { headers }) : oauthError(result.error, result.description);
  }

  if (params.grant_type === "refresh_token") {
    if (!params.refresh_token) return oauthError("invalid_request", "refresh_token is required");
    const result = await refreshGrant({ refreshToken: params.refresh_token, clientId });
    return result.ok ? NextResponse.json(result.tokens, { headers }) : oauthError(result.error, result.description);
  }

  return oauthError("unsupported_grant_type", "Use authorization_code or refresh_token");
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { ...headers, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" },
  });
}
