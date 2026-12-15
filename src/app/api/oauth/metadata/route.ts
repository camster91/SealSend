import { NextResponse } from "next/server";
import { MCP_SCOPE, siteOrigin } from "@/lib/mcp/oauth";

/** OAuth authorization server metadata (RFC 8414), served at /.well-known/oauth-authorization-server. */
export async function GET(request: Request) {
  const origin = siteOrigin(request);
  return NextResponse.json(
    {
      issuer: origin,
      authorization_endpoint: `${origin}/oauth/authorize`,
      token_endpoint: `${origin}/api/oauth/token`,
      registration_endpoint: `${origin}/api/oauth/register`,
      response_types_supported: ["code"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      // Refresh tokens are always issued; offline_access is listed for clients that ask for it.
      scopes_supported: [MCP_SCOPE, "offline_access"],
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } },
  );
}
