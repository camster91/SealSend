import { NextResponse } from "next/server";
import { requireApiHost } from "@/lib/auth/api-auth";
import { listConnectedAssistants } from "@/lib/mcp/oauth";

/** AI assistants the host has connected (Settings > AI assistants). */
export async function GET() {
  const auth = await requireApiHost();
  if (auth.error) return auth.error;
  return NextResponse.json({ assistants: await listConnectedAssistants(auth.user.id) });
}
