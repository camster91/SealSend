import { NextResponse } from "next/server";
import { requireApiHost } from "@/lib/auth/api-auth";
import { getStripe } from "@/lib/stripe";
import { buildBillingPortalParams, isStripeKeyAllowed } from "@/lib/billing";
import { getStoredStripeCustomerId } from "@/lib/user-billing";
import { rateLimit } from "@/lib/rate-limit";

/**
 * Opens the Stripe customer portal for the signed-in host's annual Pro billing
 * (cancel, update card, invoices). The portal only asks Stripe; the signed
 * webhook applies any change to user_subscriptions.
 */
export async function POST() {
  const auth = await requireApiHost();
  if (auth.error) return auth.error;
  const user = auth.user;

  if (!isStripeKeyAllowed()) {
    return NextResponse.json({ error: "Billing is not configured" }, { status: 503 });
  }

  const { success } = await rateLimit(`billing-portal:${user.id}`, { max: 20, windowSeconds: 3600 });
  if (!success) {
    return NextResponse.json({ error: "Too many attempts. Please try again later." }, { status: 429 });
  }

  const customerId = await getStoredStripeCustomerId(user.id);
  if (!customerId) {
    return NextResponse.json({ error: "There's no billing account for you yet." }, { status: 404 });
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";

  try {
    // Made when the Stripe key is saved (src/lib/provider-setup.ts). Without one, Stripe uses its dashboard default.
    const configuration = process.env.STRIPE_PORTAL_CONFIGURATION_ID;
    const session = await getStripe().billingPortal.sessions.create({
      ...buildBillingPortalParams({ customerId, siteUrl }),
      ...(configuration ? { configuration } : {}),
    });
    if (!session.url) {
      return NextResponse.json({ error: "Failed to open billing" }, { status: 500 });
    }
    return NextResponse.json({ url: session.url }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("Stripe billing portal error:", err);
    return NextResponse.json({ error: "Billing is unavailable right now. Please try again later." }, { status: 502 });
  }
}
