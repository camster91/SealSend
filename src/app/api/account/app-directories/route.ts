import { NextResponse } from "next/server";
import { requirePlatformOwner } from "@/lib/platform-owner";
import { makeReviewAccount, removeReviewAccount, reviewAccountView } from "@/lib/review-account";

/**
 * Platform owner only: the sample account for Claude's and ChatGPT's directory reviewers.
 * POST makes it (and starts over if it exists), DELETE turns it off.
 */
const NO_STORE = { headers: { "Cache-Control": "no-store" } };

export async function GET() {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;
  return NextResponse.json({ reviewer: await reviewAccountView() }, NO_STORE);
}

export async function POST() {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;
  const { email, password, expiresAt } = await makeReviewAccount();
  // The only time the password is ever sent.
  return NextResponse.json({ reviewer: { email, expiresAt }, password }, NO_STORE);
}

export async function DELETE() {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;
  await removeReviewAccount();
  return NextResponse.json({ reviewer: null }, NO_STORE);
}
