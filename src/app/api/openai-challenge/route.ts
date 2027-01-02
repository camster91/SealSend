/** Served at /.well-known/openai-apps-challenge: the bare code OpenAI asks for, saved on Settings > App directories. */
export const dynamic = "force-dynamic";

export function GET() {
  const code = process.env.OPENAI_APPS_DOMAIN_CODE;
  return new Response(code || "Not found", {
    status: code ? 200 : 404,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}
