import { NextResponse } from "next/server";
import { MCP_SCOPE, mcpResourceUrl, siteOrigin } from "@/lib/mcp/oauth";

/**
 * OAuth protected resource metadata (RFC 9728), served at /.well-known/oauth-protected-resource, and with
 * ?for=directory at /.well-known/oauth-protected-resource/mcp for the address in the app directories.
 */
export async function GET(request: Request) {
  const directory = new URL(request.url).searchParams.get("for") === "directory";
  return NextResponse.json(
    {
      resource: mcpResourceUrl(request, directory ? "/mcp" : "/api/mcp"),
      authorization_servers: [siteOrigin(request)],
      scopes_supported: [MCP_SCOPE],
      bearer_methods_supported: ["header"],
      resource_name: "SealSend",
      resource_documentation: `${siteOrigin(request)}/settings/ai`,
    },
    { headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" } },
  );
}
