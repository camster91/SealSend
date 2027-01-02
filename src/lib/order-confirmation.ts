import type Stripe from "stripe";
import { isReservedAccountEmail } from "@/lib/auth/verified-account";
import { EVENT_PASS, PRO_ANNUAL, SMS_TOP_UP } from "@/lib/constants";
import { queryOne } from "@/lib/db/client";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { REFUND_WINDOW_DAYS, SENDER_LEGAL_NAME, SENDER_POSTAL_ADDRESS, SUPPORT_EMAIL } from "@/lib/legal";
import { escapeHtml } from "@/lib/utils";

/**
 * The email a buyer gets after a paid checkout: what they bought, the amount and when it can be
 * refunded. It is not a payment receipt; Stripe sends those if "Successful payments" is on in its
 * customer email settings.
 */
export type OrderPurchase = "event_pass" | "sms_top_up" | "pro_annual";

/** Word for word from the refund policy and terms; tests/paid-launch-copy.test.tsx keeps them the same. */
export const ORDER_TERMS: Record<OrderPurchase, readonly string[]> = {
  event_pass: [
    `You can get a full refund of an Event Pass within ${REFUND_WINDOW_DAYS} days of buying it, as long as no invitations have been sent for that event yet. Once invitations have gone out, the Event Pass can't be refunded.`,
  ],
  sms_top_up: [
    `An unused SMS top-up can be refunded within ${REFUND_WINDOW_DAYS} days of buying it. Once any of its messages have been sent, it can't be refunded.`,
  ],
  pro_annual: [
    "Pro is a yearly subscription. It renews automatically at the end of each year, and we charge the payment method on file at the price in effect then, until you cancel.",
    "You can cancel at any time in Settings > Manage billing.",
    `You can get a full refund within ${REFUND_WINDOW_DAYS} days of your first Pro purchase.`,
  ],
};

function formatAmount(amount: number, currency: string): string {
  return new Intl.NumberFormat("en-US", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).format(amount / 100);
}

type OrderSession = Pick<Stripe.Checkout.Session, "amount_total" | "currency" | "total_details">;

export function buildOrderConfirmationEmail({ purchase, session, event }: {
  purchase: OrderPurchase;
  session: OrderSession;
  event?: { id: string; title: string } | null;
}): { subject: string; html: string } {
  const site = (process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app").replace(/\/$/, "");
  const title = event?.title.replace(/\s+/g, " ").trim() || "your event";
  const item = {
    event_pass: `${EVENT_PASS.name} for ${title}`,
    sms_top_up: `${SMS_TOP_UP.segments} SMS segments for ${title}`,
    pro_annual: `${PRO_ANNUAL.name}, one year`,
  }[purchase];

  const currency = (session.currency || "usd").toUpperCase();
  const tax = session.total_details?.amount_tax ?? 0;
  const total = `${formatAmount(session.amount_total ?? 0, currency)} ${currency}${tax > 0 ? `, including ${formatAmount(tax, currency)} tax` : ""}`;
  const [linkLabel, link] = event ? ["Open your event", `${site}/events/${event.id}`] : ["Open SealSend", `${site}/dashboard`];

  return {
    subject: `Your SealSend order: ${item}`,
    html: [
      "<p>Thanks for your order. Your payment went through.</p>",
      `<p><strong>What you bought:</strong> ${escapeHtml(item)}<br><strong>Total:</strong> ${total}</p>`,
      `<p><a href="${escapeHtml(link)}">${linkLabel}</a></p>`,
      ...ORDER_TERMS[purchase].map((line) => `<p>${escapeHtml(line)}</p>`),
      `<p>To ask for a refund, email <a href="mailto:${SUPPORT_EMAIL}">${SUPPORT_EMAIL}</a> from the email address on your account. Read the full <a href="${site}/refunds">refund policy</a>.</p>`,
      `<p>SealSend, ${escapeHtml(SENDER_LEGAL_NAME)}, ${escapeHtml(SENDER_POSTAL_ADDRESS)}</p>`,
    ].join("\n"),
  };
}

/**
 * Sends the order email to the account's address. Never throws: the purchase is already saved, and
 * a mail outage must not make Stripe retry it. Call it only once the payment has been applied.
 */
export async function sendOrderConfirmation(
  purchase: OrderPurchase,
  session: Stripe.Checkout.Session,
  { userId, eventId }: { userId?: string; eventId?: string },
): Promise<void> {
  if (!isEmailConfigured()) return;
  try {
    const account = userId ? await queryOne<{ email: string }>("SELECT email FROM admin_users WHERE id = $1", [userId]) : null;
    // Phone-only accounts hold a made-up address, so use the one typed at checkout.
    const to = account && !isReservedAccountEmail(account.email) ? account.email : session.customer_details?.email;
    if (!to) return;
    const event = eventId ? await queryOne<{ id: string; title: string }>("SELECT id, title FROM events WHERE id = $1", [eventId]) : null;
    await sendEmail({ to, replyTo: SUPPORT_EMAIL, ...buildOrderConfirmationEmail({ purchase, session, event }) });
  } catch (error) {
    console.error(`[order-confirmation] Couldn't email the buyer for checkout ${session.id}`, error);
  }
}
