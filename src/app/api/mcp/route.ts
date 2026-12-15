import { NextResponse } from "next/server";
import { bearerToken, mcpResourceUrl, siteOrigin, userForAccessToken } from "@/lib/mcp/oauth";
import { handleRpc, type JsonRpcResponse } from "@/lib/mcp/server";
import { rateLimit } from "@/lib/rate-limit";

/**
 * MCP endpoint for AI assistants (Claude, ChatGPT, ...). Streamable HTTP, stateless, JSON replies.
 * Auth: OAuth 2.1 Bearer access token from /api/oauth/token. Cookies are never used here.
 * Setup and tool list: docs/mcp.md.
 */
export const runtime = "nodejs";

const baseHeaders = {
  "Cache-Control": "no-store",
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "WWW-Authenticate, Mcp-Session-Id",
};

function unauthorized(request: Request, description: string) {
  const metadata = `${siteOrigin(request)}/.well-known/oauth-protected-resource`;
  return NextResponse.json(
    { jsonrpc: "2.0", id: null, error: { code: -32001, message: description } },
    {
      status: 401,
      headers: { ...baseHeaders, "WWW-Authenticate": `Bearer resource_metadata="${metadata}", error="invalid_token", error_description="${description}"` },
    },
  );
}

export async function POST(request: Request) {
  const token = bearerToken(request.headers.get("authorization"));
  if (!token) return unauthorized(request, "Sign in to SealSend to use these tools.");
  const identity = await userForAccessToken(token);
  if (!identity) return unauthorized(request, "Your SealSend sign-in expired. Reconnect to continue.");

  const limited = await rateLimit(`mcp:${identity.user.id}`, { max: 300, windowSeconds: 300 });
  if (!limited.success) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Too many requests. Wait a minute and try again." } }, { status: 429, headers: baseHeaders });
  }

  const payload = await request.json().catch(() => undefined);
  if (payload === undefined) {
    return NextResponse.json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, { status: 400, headers: baseHeaders });
  }
  const origin = new URL(mcpResourceUrl(request)).origin;
  const messages = Array.isArray(payload) ? payload.slice(0, 20) : [payload];
  const replies: JsonRpcResponse[] = [];
  for (const message of messages) {
    const reply = await handleRpc(message, identity.user, origin);
    if (reply) replies.push(reply);
  }
  if (replies.length === 0) return new NextResponse(null, { status: 202, headers: baseHeaders });
  return NextResponse.json(Array.isArray(payload) ? replies : replies[0], { headers: baseHeaders });
}

/** No server-initiated stream: this server answers each POST directly. */
export function GET() {
  return NextResponse.json({ error: "Use POST for MCP requests." }, { status: 405, headers: { ...baseHeaders, Allow: "POST, OPTIONS" } });
}

export function DELETE() {
  return new NextResponse(null, { status: 405, headers: { ...baseHeaders, Allow: "POST, OPTIONS" } });
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...baseHeaders,
      "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type, Mcp-Protocol-Version, Mcp-Session-Id, Accept",
    },
  });
}
