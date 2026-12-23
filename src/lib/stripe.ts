import Stripe from "stripe";
import { EVENT_PASS, SMS_TOP_UP } from "@/lib/constants";
import { automaticTaxCheckoutParams } from "@/lib/billing";

let stripeInstance: Stripe | null = null;
let stripeInstanceKey: string | null = null;

// The key can change while the Worker runs (Settings > Email, SMS, payments and AI),
// so the client is rebuilt whenever the key in process.env changes.
export function getStripe(): Stripe {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) {
    throw new Error("Missing STRIPE_SECRET_KEY environment variable");
  }
  if (!stripeInstance || stripeInstanceKey !== key) {
    stripeInstance = new Stripe(key);
    stripeInstanceKey = key;
  }
  return stripeInstance;
}

// Per-event pricing. Only the Event Pass is sold; legacy one-time tiers keep
// working for events that already bought them (see src/lib/entitlements.ts).
export async function createCheckoutSession({
  eventId,
  userId,
  eventTitle,
}: {
  eventId: string;
  userId: string;
  eventTitle: string;
}): Promise<string> {
  const stripe = getStripe();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";
  const tier = "event_pass";

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{
      price_data: {
        currency: "usd",
        product_data: {
          name: `SealSend ${EVENT_PASS.name} — "${eventTitle}"`,
          description: `One event for up to ${EVENT_PASS.guestsPerEvent} guests: email and SMS invitations, guest tags, announcements, sign-up board, analytics, co-hosts, and no SealSend badge.`,
        },
        unit_amount: EVENT_PASS.priceCents,
      },
      quantity: 1,
    }],
    metadata: { eventId, tier, userId },
    success_url: `${siteUrl}/events/${eventId}?upgraded=true`,
    cancel_url: `${siteUrl}/events/${eventId}`,
    payment_intent_data: {
      metadata: { eventId, tier, userId },
      description: `${EVENT_PASS.name} for "${eventTitle}"`,
    },
    allow_promotion_codes: true,
    ...automaticTaxCheckoutParams(),
  });

  if (!session.url) {
    throw new Error("Failed to create checkout session URL");
  }

  return session.url;
}

// SMS top-up for an Event Pass event that has used its included segments.
export async function createSmsTopUpCheckoutSession({
  eventId,
  userId,
  eventTitle,
}: {
  eventId: string;
  userId: string;
  eventTitle: string;
}): Promise<string> {
  const stripe = getStripe();
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";
  const metadata = { eventId, userId, kind: "sms_top_up", segments: String(SMS_TOP_UP.segments) };

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    line_items: [{
      price_data: {
        currency: "usd",
        product_data: {
          name: `SealSend SMS top-up — "${eventTitle}"`,
          description: `${SMS_TOP_UP.segments} additional SMS segments for this event.`,
        },
        unit_amount: SMS_TOP_UP.priceCents,
      },
      quantity: 1,
    }],
    metadata,
    success_url: `${siteUrl}/events/${eventId}?sms_top_up=true`,
    cancel_url: `${siteUrl}/events/${eventId}`,
    payment_intent_data: { metadata, description: `SMS top-up for "${eventTitle}"` },
    ...automaticTaxCheckoutParams(),
  });

  if (!session.url) {
    throw new Error("Failed to create checkout session URL");
  }

  return session.url;
}
