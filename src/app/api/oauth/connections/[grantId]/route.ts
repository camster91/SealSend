import { NextResponse } from "next/server";
import { requireApiHost } from "@/lib/auth/api-auth";
import { revokeConnectedAssistant } from "@/lib/mcp/oauth";

/** Disconnect an AI assistant. Its tokens stop working at once. */
export async function DELETE(_request: Request, { params }: { params: Promise<{ grantId: string }> }) {
  const auth = await requireApiHost();
  if (auth.error) return auth.error;
  const { grantId } = await params;
  if (!(await revokeConnectedAssistant(auth.user.id, grantId))) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true });
}
