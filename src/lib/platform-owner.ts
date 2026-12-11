import { NextResponse } from "next/server";
import { requireApiHost, type AuthenticatedUser } from "@/lib/auth/api-auth";
import { queryOne } from "@/lib/db/client";

/** True when the account is the SealSend operator (admin_users.is_platform_owner). */
export async function isPlatformOwner(userId: string): Promise<boolean> {
  try {
    const row = await queryOne<{ is_platform_owner: number | null }>(
      "SELECT is_platform_owner FROM admin_users WHERE id = $1",
      [userId],
    );
    return row?.is_platform_owner === 1;
  } catch {
    // Column missing until the 2026-12-11 migration runs: nobody is the owner yet.
    return false;
  }
}

/** Only the platform owner gets through. Everyone else sees a plain 404, so the page stays hidden. */
export async function requirePlatformOwner(): Promise<{ user: AuthenticatedUser; error?: undefined } | { user?: undefined; error: NextResponse }> {
  const auth = await requireApiHost();
  if (auth.error) return auth;
  if (!(await isPlatformOwner(auth.user.id))) return { error: NextResponse.json({ error: "Not found" }, { status: 404 }) };
  return { user: auth.user };
}
