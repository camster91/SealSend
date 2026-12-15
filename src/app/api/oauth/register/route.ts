import { NextResponse } from "next/server";
import { registerClient } from "@/lib/mcp/oauth";
import { getClientIp, rateLimit } from "@/lib/rate-limit";

const headers = { "Cache-Control": "no-store", "Access-Control-Allow-Origin": "*" };

/** Dynamic client registration (RFC 7591) for AI assistants. Clients are public and use PKCE. */
export async function POST(request: Request) {
  const limited = await rateLimit(`oauth-register:${getClientIp(request)}`, { max: 20, windowSeconds: 3600 });
  if (!limited.success) {
    return NextResponse.json({ error: "slow_down", error_description: "Too many registrations. Try again later." }, { status: 429, headers });
  }
  const result = await registerClient(await request.json().catch(() => null));
  if (!result.ok) {
    return NextResponse.json({ error: result.error, error_description: result.description }, { status: 400, headers });
  }
  return NextResponse.json(
    {
      client_id: result.client.client_id,
      client_name: result.client.client_name,
      redirect_uris: result.client.redirect_uris,
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      client_id_issued_at: Math.floor(Date.now() / 1000),
    },
    { status: 201, headers },
  );
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: { ...headers, "Access-Control-Allow-Methods": "POST, OPTIONS", "Access-Control-Allow-Headers": "Content-Type" },
  });
}
