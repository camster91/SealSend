import { NextResponse } from "next/server";
import { requireApiHost } from "@/lib/auth/api-auth";
import { getStripe } from "@/lib/stripe";
import { isStripeKeyAllowed, subscriptionPeriodEnd, summarizeAccountPlan } from "@/lib/billing";
import { getUserTier } from "@/lib/subscription";
import { getStoredProSubscription } from "@/lib/user-billing";

/** The signed-in host's account plan for the Settings "Your plan" block. */
export async function GET() {
  const auth = await requireApiHost();
  if (auth.error) return auth.error;
  const user = auth.user;

  const [accountPlan, subscription] = await Promise.all([
    getUserTier(user.id),
    getStoredProSubscription(user.id),
  ]);
  const billingConfigured = isStripeKeyAllowed();

  // cancel_at_period_end isn't stored for Pro, so ask Stripe. Fall back to the stored row on any error.
  let live: { periodEnd: string | null; cancelAtPeriodEnd: boolean } | null = null;
  const subscriptionId = subscription?.stripe_subscription_id;
  if (billingConfigured && subscriptionId && subscription?.tier === "pro_annual" && subscription.status !== "canceled") {
    try {
      const stripeSubscription = await getStripe().subscriptions.retrieve(subscriptionId);
      const cancelAt = stripeSubscription.cancel_at;
      live = {
        periodEnd: typeof cancelAt === "number" ? new Date(cancelAt * 1000).toISOString() : subscriptionPeriodEnd(stripeSubscription),
        cancelAtPeriodEnd: Boolean(stripeSubscription.cancel_at_period_end || cancelAt),
      };
    } catch (err) {
      console.error("Stripe subscription lookup failed:", err);
    }
  }

  return NextResponse.json(
    { plan: summarizeAccountPlan({ accountPlan, subscription, live, billingConfigured }) },
    { headers: { "Cache-Control": "no-store" } },
  );
}
