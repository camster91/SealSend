import { NextResponse } from "next/server";
import { MCP_SCOPE, mcpResourceUrl, siteOrigin } from "@/lib/mcp/oauth";

/** OAuth protected resource metadata (RFC 9728), served at /.well-known/oauth-protected-resource. */
export async function GET(request: Request) {
  return NextResponse.json(
    {
      resource: mcpResourceUrl(request),
      authorization_servers: [siteOrigin(request)],
      scopes_supported: [MCP_SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "SealSend",
      resource_documentation: `${siteOrigin(request)}/settings/ai`,
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } },
  );
}
