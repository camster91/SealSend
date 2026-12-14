import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { EnhancedLoginForm } from "@/components/auth/EnhancedLoginForm";
import { isTwilioConfigured } from "@/lib/twilio";
import { isEmailConfigured } from "@/lib/email";
import { authSwitchHref, pickedTemplate, startsEventCreation } from "@/lib/auth/post-auth-redirect";

export const metadata: Metadata = {
  title: "Host Sign In - SealSend",
};

// Rendered per request so the SMS option follows the runtime Twilio configuration,
// not whatever the build environment happened to have.
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ redirect?: string | string[]; plan?: string | string[] }> }) {
  const params = await searchParams;
  const redirect = typeof params.redirect === "string" ? params.redirect : null;
  const plan = typeof params.plan === "string" ? params.plan : null;
  // Someone sent here on their way into the event builder (a "Use this style"
  // link, say) is often new: keep their place if they choose to create an account.
  const creatingEvent = startsEventCreation(redirect);
  const template = pickedTemplate(redirect);
  const signupHref = authSwitchHref("/signup", { redirect, plan });
  const smsEnabled = isTwilioConfigured();
  // Without an email provider no code can arrive, so start on the password form.
  const emailEnabled = isEmailConfigured();
  const defaultMethod = emailEnabled ? "email" : "password";
  return (
    <>
      <div className="mb-8 text-center">
        <h1 className="font-display text-3xl text-ink">{creatingEvent ? "Start your event" : "Welcome back"}</h1>
        <p className="mt-3 text-neutral-600">
          {creatingEvent ? "Sign in to keep going. New here? Create a free account and we’ll take you straight to it." : "Sign in to manage your events and guests."}
        </p>
        {template && (
          <p className="mt-3 rounded-lg border border-border bg-neutral-50 px-3 py-2 text-sm text-ink">
            You picked the <strong>{template.name}</strong> style. We&apos;ll keep it for you.
          </p>
        )}
        {creatingEvent && (
          <Link
            href={signupHref}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-lg border border-ink/20 bg-white px-5 text-sm font-semibold text-ink hover:border-ink/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
          >
            Create a free account
          </Link>
        )}
      </div>

      <Suspense fallback={<div className="h-64 animate-pulse rounded-lg bg-neutral-100" />}>
        <EnhancedLoginForm defaultMethod={defaultMethod} emailEnabled={emailEnabled} smsEnabled={smsEnabled} />
      </Suspense>

      <div className="mt-8 border-t border-border pt-6">
        <div className="text-center">
          <p className="text-sm text-neutral-600">
            New to SealSend?{" "}
            <Link
              href={signupHref}
              className="font-medium text-ink underline underline-offset-4 decoration-ink/30 hover:decoration-ink"
            >
              Create an account
            </Link>
          </p>
        </div>
      </div>
    </>
  );
}
