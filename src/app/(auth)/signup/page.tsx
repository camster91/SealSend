import type { Metadata } from "next";
import { Suspense } from "react";
import { SignupForm } from "@/components/auth/SignupForm";
import { BETA_MODE } from "@/lib/constants";
import { isPasswordSignupEnabled } from "@/lib/email";
import { pickedTemplate } from "@/lib/auth/post-auth-redirect";

export const metadata: Metadata = {
  title: "Create Account",
};

// Rendered per request so the sign-up method follows the runtime email configuration.
export const dynamic = "force-dynamic";

export default async function SignupPage({ searchParams }: { searchParams: Promise<{ redirect?: string | string[] }> }) {
  const passwordSignup = isPasswordSignupEnabled();
  const { redirect } = await searchParams;
  const template = pickedTemplate(typeof redirect === "string" ? redirect : null);
  return (
    <>
      <div className="mb-6 text-center">
        <h1 className="font-display text-3xl text-ink">Let&apos;s make your invitation.</h1>
        <p className="mt-3 text-sm text-neutral-600">
          {passwordSignup
            ? "Create your account with your email and a password, then add your event details and preview the invitation before sharing it."
            : "Start with your email. We’ll send a secure sign-in code, then you can add your event details and preview the invitation before sharing it."}
        </p>
        {template && (
          <p className="mt-3 rounded-lg border border-border bg-neutral-50 px-3 py-2 text-sm text-ink">
            You picked the <strong>{template.name}</strong> style. It&apos;ll be ready as soon as you&apos;re in.
          </p>
        )}
        {BETA_MODE && <p className="mt-3 text-sm font-medium text-ink">Free during the beta: one active event, up to 100 guests. No card needed.</p>}
      </div>
      <Suspense>
        <SignupForm passwordSignup={passwordSignup} />
      </Suspense>
    </>
  );
}
