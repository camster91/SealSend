import { NextResponse } from "next/server";
import { queryOne } from "@/lib/db/client";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { requirePlatformOwner } from "@/lib/platform-owner";
import { rateLimit } from "@/lib/rate-limit";

/** Sends one test email to the owner's own address, to prove the saved Mailgun keys work. */
export async function POST() {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;

  const limit = await rateLimit(`provider-settings-test:${auth.user.id}`, { max: 5, windowSeconds: 3_600 });
  if (!limit.success) return NextResponse.json({ error: "Too many test emails. Try again in an hour." }, { status: 429 });

  if (!isEmailConfigured()) return NextResponse.json({ error: "Email isn't set up yet. Save the Mailgun keys first." }, { status: 400 });

  const account = await queryOne<{ email: string }>("SELECT email FROM admin_users WHERE id = $1", [auth.user.id]);
  if (!account?.email) return NextResponse.json({ error: "Your account has no email address." }, { status: 400 });

  try {
    await sendEmail({
      to: account.email,
      subject: "SealSend test email",
      html: "<p>This is a test from Settings &gt; Email, SMS, payments and AI. Your Mailgun keys work.</p>",
      text: "This is a test from Settings > Email, SMS, payments and AI. Your Mailgun keys work.",
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    console.error("[provider-settings] test email failed", message);
    if (/approved for controlled testing/.test(message)) {
      return NextResponse.json({ error: "Sending is in test-only mode and your address isn't on the allowed list (COMMUNICATIONS_ALLOWED_RECIPIENTS)." }, { status: 400 });
    }
    return NextResponse.json({ error: "The test email didn't send. Check the Mailgun API key and domain." }, { status: 502 });
  }

  return NextResponse.json({ sentTo: account.email });
}
