import { NextResponse } from "next/server";
import { requireApiHost } from "@/lib/auth/api-auth";
import { checkAuthorizeRequest, createAuthorizationCode, redirectWith } from "@/lib/mcp/oauth";
import { rateLimit } from "@/lib/rate-limit";

/**
 * The host's answer on /oauth/authorize. Same-origin only (src/proxy.ts checks Origin) and cookie-signed-in.
 * Returns the address to send the browser to, because the page's CSP (form-action 'self')
 * would block a form redirect to the AI app.
 */
export async function POST(request: Request) {
  const auth = await requireApiHost();
  if (auth.error) return auth.error;
  const limited = await rateLimit(`oauth-authorize:${auth.user.id}`, { max: 30, windowSeconds: 3600 });
  if (!limited.success) return NextResponse.json({ error: "Too many attempts. Try again later." }, { status: 429 });

  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const decision = body?.decision;
  const values = Object.fromEntries(
    ["client_id", "redirect_uri", "response_type", "state", "code_challenge", "code_challenge_method", "resource"].map((key) => [
      key,
      typeof body?.[key] === "string" ? (body[key] as string) : undefined,
    ]),
  );
  const check = await checkAuthorizeRequest(values);
  if (!check.ok) {
    if (!check.redirect) return NextResponse.json({ error: check.message }, { status: 400 });
    return NextResponse.json({ redirectTo: redirectWith(check.redirectUri, { error: check.error, error_description: check.description, state: check.state }) });
  }
  const { request: authorize } = check;
  if (decision !== "allow") {
    return NextResponse.json({ redirectTo: redirectWith(authorize.redirectUri, { error: "access_denied", state: authorize.state }) });
  }
  const code = await createAuthorizationCode(authorize, auth.user.id);
  return NextResponse.json({ redirectTo: redirectWith(authorize.redirectUri, { code, state: authorize.state }) });
}
