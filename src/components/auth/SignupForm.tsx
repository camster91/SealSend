"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { AuthService } from "@/lib/auth/auth-service";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { signupSchema } from "@/lib/validations";
import { normalizeMarketingChannel } from "@/lib/analytics/marketing-attribution";
import { authSwitchHref, signupDestination } from "@/lib/auth/post-auth-redirect";
import Link from "next/link";
import { EVENT_PASS } from "@/lib/constants";

export function SignupForm({ passwordSignup = false }: { passwordSignup?: boolean } = {}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [step, setStep] = useState<"email" | "code">("email");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const router = useRouter();
  const searchParams = useSearchParams();
  const authService = new AuthService();
  const plan = searchParams.get("plan");
  // Where the visitor was heading (a template they picked, for example); otherwise the event builder.
  const destination = signupDestination(searchParams.get("redirect"), plan);
  const signInHref = authSwitchHref("/login", { redirect: searchParams.get("redirect"), plan });
  const planLabel = plan === 'pro_annual' ? 'SealSend Pro — $124.99 USD/year' :
    plan === 'event_pass' ? `${EVENT_PASS.name} — $${(EVENT_PASS.priceCents / 100).toFixed(2)} USD per event` :
    plan ? `${plan.charAt(0).toUpperCase()}${plan.slice(1)} — one-time event upgrade` : null;

  const isEmailValid = useMemo(() => {
    if (!email.trim()) return false;
    const result = signupSchema.safeParse({ email: email.trim() });
    return result.success;
  }, [email]);

  async function handlePasswordSignup(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim() || password.length < 8) return;
    setError(null);
    setLoading(true);
    try {
      const response = await fetch("/api/auth/signup-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          email: email.trim(),
          password,
          channel: normalizeMarketingChannel(searchParams.get("source") ?? "direct"),
        }),
      });
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.success) {
        router.push(destination);
        router.refresh();
      } else {
        setError(result.error || "Could not create your account. Please try again.");
      }
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleSendCode(e: React.FormEvent) {
    e.preventDefault();
    if (!email.trim()) return;
    setError(null);
    setLoading(true);

    try {
      const result = await authService.sendLoginCode({
        method: "email",
        email: email.trim(),
      });

      if (result.success) {
        setStep("code");
      } else {
        setError(result.message);
      }
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent) {
    e.preventDefault();
    if (!code.trim()) return;
    setError(null);
    setLoading(true);

    try {
      const result = await authService.verifyCode({
        method: "email",
        email: email.trim(),
        code: code.trim(),
        channel: normalizeMarketingChannel(searchParams.get("source") ?? "direct"),
      });

      if (result.success) {
        router.push(destination);
        router.refresh();
      } else {
        setError(result.message);
      }
    } catch {
      setError("An unexpected error occurred. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  if (step === "code") {
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-border bg-neutral-50 p-4 text-center">
          <div className="mx-auto mb-2 flex h-10 w-10 items-center justify-center rounded-full bg-white ring-1 ring-border" aria-hidden="true">
            <svg className="h-5 w-5 text-ink" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
              <path strokeLinecap="round" strokeLinejoin="round" d="M21.75 6.75v10.5a2.25 2.25 0 01-2.25 2.25h-15a2.25 2.25 0 01-2.25-2.25V6.75m19.5 0A2.25 2.25 0 0019.5 4.5h-15a2.25 2.25 0 00-2.25 2.25m19.5 0v.243a2.25 2.25 0 01-1.07 1.916l-7.5 4.615a2.25 2.25 0 01-2.36 0L3.32 8.91a2.25 2.25 0 01-1.07-1.916V6.75" />
            </svg>
          </div>
          <p className="text-sm font-semibold text-ink">Check your email</p>
          <p className="mt-1 text-sm text-neutral-600">
            We sent a verification code to <strong>{email}</strong>
          </p>
        </div>

        <p className="text-center text-sm text-muted-foreground">
          Enter the 6-digit code below:
        </p>

        <form onSubmit={handleVerifyCode} className="space-y-4">
          <Input
            id="otp-code"
            label="Verification Code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            placeholder="Enter 6-digit code"
            value={code}
            // No maxLength: a pasted "123 456" would be cut to "123 45". Keep the first 6 digits instead.
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
          />

          {error && (
            <div role="alert" className="rounded-lg border border-error-100 bg-error-50 p-3 text-sm text-accent-red">
              {error}
            </div>
          )}

          <Button type="submit" loading={loading} className="w-full">
            Verify Code
          </Button>
        </form>

        <div className="flex items-center justify-between text-sm">
          <button
            type="button"
            onClick={() => { setStep("email"); setError(null); setCode(""); }}
            className="inline-flex min-h-11 items-center rounded-lg font-medium text-ink underline-offset-4 hover:underline"
          >
            Use a different email
          </button>
          <button
            type="button"
            onClick={() => handleSendCode({ preventDefault: () => {} } as React.FormEvent)}
            disabled={loading}
            className="inline-flex min-h-11 items-center rounded-lg font-medium text-ink underline-offset-4 hover:underline disabled:opacity-50"
          >
            Resend code
          </button>
        </div>
      </div>
    );
  }

  if (passwordSignup) {
    return (
      <form onSubmit={handlePasswordSignup} className="space-y-4">
        {planLabel && (
          <div role="status" className="rounded-lg border border-border bg-neutral-50 p-3 text-sm text-ink">
            Selected plan: <strong>{planLabel}</strong>. You&apos;ll continue after signing in.
          </div>
        )}
        <Input
          id="email"
          label="Email"
          type="email"
          placeholder="you@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
        />
        <Input
          id="password"
          label="Password"
          type="password"
          placeholder="At least 8 characters"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          minLength={8}
          autoComplete="new-password"
        />

        {error && (
          <div role="alert" className="rounded-lg border border-error-100 bg-error-50 p-3 text-sm text-accent-red">
            {error}
          </div>
        )}

        <Button type="submit" disabled={!isEmailValid || password.length < 8} loading={loading} className="w-full">
          Create account
        </Button>

        <p className="text-center text-xs text-muted-foreground">
          By creating an account you agree to the{" "}
          <Link href="/terms" className="font-medium text-ink underline underline-offset-2">Terms</Link>
          {" "}and{" "}
          <Link href="/privacy" className="font-medium text-ink underline underline-offset-2">Privacy Policy</Link>.
        </p>

        <p className="text-center text-sm text-muted-foreground">
          Already have an account?{" "}
          <Link href={signInHref} className="font-medium text-ink underline underline-offset-4 decoration-ink/30 hover:decoration-ink">
            Sign in
          </Link>
        </p>
      </form>
    );
  }

  return (
    <form onSubmit={handleSendCode} className="space-y-4">
      {planLabel && (
        <div role="status" className="rounded-lg border border-border bg-neutral-50 p-3 text-sm text-ink">
          Selected plan: <strong>{planLabel}</strong>. You&apos;ll continue after signing in.
        </div>
      )}
      <Input
        id="email"
        label="Email"
        type="email"
        placeholder="you@example.com"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
      />

      {error && (
        <div role="alert" className="rounded-lg border border-error-100 bg-error-50 p-3 text-sm text-accent-red">
          {error}
        </div>
      )}

      <Button type="submit" disabled={!isEmailValid} loading={loading} className="w-full">
        Email my sign-in code
      </Button>

      <p className="text-center text-xs text-muted-foreground">
        By creating an account you agree to the{" "}
        <Link href="/terms" className="font-medium text-ink underline underline-offset-2">Terms</Link>
        {" "}and{" "}
        <Link href="/privacy" className="font-medium text-ink underline underline-offset-2">Privacy Policy</Link>.
      </p>

      <p className="text-center text-xs text-muted-foreground">
        No password needed. We&apos;ll email you a secure code to sign in.
      </p>

      <p className="text-center text-sm text-muted-foreground">
        Already have an account?{" "}
        <Link href={signInHref} className="font-medium text-ink underline underline-offset-4 decoration-ink/30 hover:decoration-ink">
          Sign in
        </Link>
      </p>
    </form>
  );
}
