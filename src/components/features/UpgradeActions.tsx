"use client";

import { useState } from "react";
import { Loader2, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import { BETA_MODE, EVENT_PASS, PRO_ANNUAL } from "@/lib/constants";
import { startEventPassCheckout, startProCheckout } from "@/lib/checkout-client";
import { hasUpgrade, type UpgradeOptions } from "@/lib/upgrade-offers";

const BUTTON = "inline-flex min-h-11 items-center justify-center gap-2 rounded-[10px] px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-60";

export const EVENT_PASS_PRICE = `$${(EVENT_PASS.priceCents / 100).toFixed(EVENT_PASS.priceCents % 100 === 0 ? 0 : 2)}`;
export const PRO_PRICE = `$${PRO_ANNUAL.price}/yr`;

type CheckoutPlan = "event_pass" | "pro_annual";

/** Starts a checkout and keeps its busy and error state. */
export function useCheckout() {
  const [busy, setBusy] = useState<CheckoutPlan | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(plan: CheckoutPlan, eventId?: string) {
    if (busy) return;
    setError(null);
    setBusy(plan);
    const result = plan === "event_pass" && eventId ? await startEventPassCheckout(eventId) : await startProCheckout();
    // On success the page is leaving for Stripe; keep the button busy until it does.
    if (!result.ok) {
      setError(result.error);
      setBusy(null);
    }
  }

  return { busy, error, start };
}

interface CheckoutButtonProps {
  plan: CheckoutPlan;
  eventId?: string;
  variant?: "primary" | "secondary" | "link";
  className?: string;
  children: React.ReactNode;
}

/** One button that starts Event Pass or Pro checkout, with its own error message. */
export function CheckoutButton({ plan, eventId, variant = "primary", className, children }: CheckoutButtonProps) {
  const { busy, error, start } = useCheckout();
  if (BETA_MODE) return null;
  return (
    <div className={className}>
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => void start(plan, eventId)}
        className={cn(
          variant === "link"
            ? "inline-flex min-h-11 items-center text-sm font-semibold text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60"
            : BUTTON,
          variant === "primary" && "bg-ink text-white hover:bg-primary-700",
          variant === "secondary" && "border border-ink bg-white text-ink",
        )}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : variant === "primary" ? <Sparkles className="h-4 w-4" aria-hidden="true" /> : null}
        {children}
      </button>
      {error && <p role="alert" className="mt-2 text-sm text-wax">{error}</p>}
    </div>
  );
}

interface UpgradeActionsProps {
  /** The event the Event Pass would be bought for. Without it only Pro is offered. */
  eventId?: string;
  upgrade: UpgradeOptions;
  /** Label for the Pro option when it is the only one. */
  proLabel?: string;
  className?: string;
}

/**
 * The upgrade choices for a limit the host just hit: Event Pass for this event
 * first, Pro as the alternative. Renders nothing in beta or when nothing can be bought.
 */
export function UpgradeActions({ eventId, upgrade, proLabel = `Go Pro (${PRO_PRICE})`, className }: UpgradeActionsProps) {
  const { busy, error, start } = useCheckout();
  if (BETA_MODE || !hasUpgrade(upgrade)) return null;
  const showPass = upgrade.eventPass && Boolean(eventId);
  return (
    <div className={cn("space-y-2", className)}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {showPass && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void start("event_pass", eventId)}
            className={cn(BUTTON, "bg-ink text-white hover:bg-primary-700")}
          >
            {busy === "event_pass" ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Sparkles className="h-4 w-4" aria-hidden="true" />}
            {`Upgrade this event — ${EVENT_PASS_PRICE} (${EVENT_PASS.name}, ${EVENT_PASS.guestsPerEvent} guests)`}
          </button>
        )}
        {upgrade.pro && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void start("pro_annual")}
            className={showPass
              ? "inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink disabled:opacity-60"
              : cn(BUTTON, "bg-ink text-white hover:bg-primary-700")}
          >
            {busy === "pro_annual" && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
            {showPass ? `or go Pro (${PRO_PRICE}, unlimited events)` : proLabel}
          </button>
        )}
      </div>
      {error && <p role="alert" className="text-sm text-wax">{error}</p>}
    </div>
  );
}

/**
 * Shown in the builder when the host came from pricing with ?plan=event_pass:
 * the event exists now, so the pass can be bought for it.
 */
export function EventPassOffer({ eventId, className }: { eventId: string; className?: string }) {
  if (BETA_MODE) return null;
  return (
    <section aria-labelledby="event-pass-offer" className={cn("space-y-3 rounded-2xl border border-ink/20 bg-white p-4 sm:p-5", className)}>
      <h2 id="event-pass-offer" className="text-sm font-semibold text-ink">{`Finish your ${EVENT_PASS.name}`}</h2>
      <p className="text-sm text-ink/80">
        {`${EVENT_PASS_PRICE} once for this event: up to ${EVENT_PASS.guestsPerEvent} guests, SMS invites, updates, analytics and no SealSend badge.`}
      </p>
      <CheckoutButton plan="event_pass" eventId={eventId}>{`Get ${EVENT_PASS.name} — ${EVENT_PASS_PRICE}`}</CheckoutButton>
      <p className="text-xs text-muted-foreground">You can also add it later from your event page.</p>
    </section>
  );
}
