"use client";

import Link from "next/link";
import { Lock, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { BETA_MODE, EVENT_PASS, PRO_ANNUAL } from "@/lib/constants";
import { CheckoutButton, EVENT_PASS_PRICE } from "@/components/features/UpgradeActions";

interface FeatureGateProps {
  children: React.ReactNode;
  /** Whether this event (or the host's Pro plan) already includes the feature. */
  hasAccess: boolean;
  featureName: string;
  featureDescription?: string;
  /** With an event, the button starts that event's Event Pass checkout; without one it links to /pricing. */
  eventId?: string;
  className?: string;
  mode?: "overlay" | "hide" | "banner";
}

/** "Announcements comes with Event Pass ($12 for this event) or SealSend Pro." */
export function featureGateMessage(featureName: string, eventId?: string): string {
  const pass = eventId ? `${EVENT_PASS.name} (${EVENT_PASS_PRICE} for this event)` : `${EVENT_PASS.name} (${EVENT_PASS_PRICE} per event)`;
  return `${featureName} comes with ${pass} or ${PRO_ANNUAL.name}.`;
}

const LINK = "inline-flex min-h-11 items-center text-sm font-medium text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink";

function GateActions({ eventId, centered = false }: { eventId?: string; centered?: boolean }) {
  if (!eventId) {
    return (
      <Link href="/pricing" className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-[10px] bg-ink px-5 text-sm font-semibold text-white hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2">
        <Sparkles className="h-4 w-4" aria-hidden="true" />
        See plans
      </Link>
    );
  }
  return (
    <div className={cn("mt-3 flex flex-wrap items-center gap-x-4 gap-y-1", centered && "justify-center")}>
      <CheckoutButton plan="event_pass" eventId={eventId} className={centered ? "text-center" : undefined}>
        {`Get ${EVENT_PASS.name} — ${EVENT_PASS_PRICE}`}
      </CheckoutButton>
      <Link href="/pricing" className={LINK}>Compare plans</Link>
    </div>
  );
}

export function FeatureGate({
  children,
  hasAccess,
  featureName,
  featureDescription,
  eventId,
  className,
  mode = "overlay",
}: FeatureGateProps) {
  // In beta mode, all features are unlocked
  if (BETA_MODE || hasAccess) {
    return <>{children}</>;
  }

  if (mode === "hide") {
    return null;
  }

  const message = featureGateMessage(featureName, eventId);

  if (mode === "banner") {
    return (
      <div
        className={cn(
          "rounded-2xl border border-border bg-white p-4",
          className
        )}
      >
        <div className="flex items-start gap-3">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-50" aria-hidden="true">
            <Sparkles className="h-4 w-4 text-ink" />
          </div>
          <div className="flex-1">
            <p className="font-medium text-ink">{message}</p>
            {featureDescription && (
              <p className="mt-1 text-sm text-neutral-600">{featureDescription}</p>
            )}
            <GateActions eventId={eventId} />
          </div>
        </div>
      </div>
    );
  }

  // Default overlay mode
  return (
    <div className={cn("relative", className)}>
      {children}
      <div className="absolute inset-0 flex flex-col items-center justify-center rounded-2xl bg-white/90 p-6 text-center backdrop-blur-sm">
        <div className="flex h-12 w-12 items-center justify-center rounded-full bg-primary-50" aria-hidden="true">
          <Lock className="h-6 w-6 text-ink" />
        </div>
        <h3 className="mt-4 text-lg font-semibold text-ink">
          {featureName}
        </h3>
        {featureDescription && (
          <p className="mt-1 max-w-xs text-sm text-neutral-600">
            {featureDescription}
          </p>
        )}
        <p className="mt-2 max-w-sm text-sm text-neutral-600">{message}</p>
        <GateActions eventId={eventId} centered />
      </div>
    </div>
  );
}

interface UsageLimitProps {
  current: number;
  limit: number;
  label: string;
  className?: string;
}

export function UsageLimit({ current, limit, label, className }: UsageLimitProps) {
  const percentage = Math.min((current / limit) * 100, 100);
  const isNearLimit = percentage >= 80;
  const isAtLimit = percentage >= 100;

  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex items-center justify-between text-sm">
        <span className="text-neutral-600">{label}</span>
        <span
          className={cn(
            "font-medium",
            isAtLimit ? "text-error-700" : "text-ink"
          )}
        >
          {current} / {limit}
        </span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-neutral-100">
        <div
          className={cn(
            "h-full rounded-full transition-all duration-300",
            isAtLimit
              ? "bg-error-500"
              : isNearLimit
              ? "bg-warning-500"
              : "bg-ink"
          )}
          style={{ width: `${percentage}%` }}
        />
      </div>
      {isNearLimit && !isAtLimit && (
        <p className="text-xs text-neutral-700">
          You&apos;re approaching your limit. Consider upgrading for more.
        </p>
      )}
      {isAtLimit && (
        <p className="text-xs text-error-700">
          You&apos;ve reached your limit. Upgrade to continue.
        </p>
      )}
    </div>
  );
}
