/*
 * DRAFT FOR OWNER / LEGAL REVIEW — not yet shown on the live site.
 *
 * The refund policy for the paid launch. /refunds shows it only when BETA_MODE is false
 * (it returns 404 during the beta), and the sitemap and footer link to it only then.
 * The owner must confirm: the 14-day windows, the "no invitations sent" test for an
 * Event Pass, refunds of unused SMS top-ups within 14 days, that a refunded Event Pass
 * returns the event to Free limits, and the 5 to 10 business day timing (Stripe's usual
 * range for card refunds).
 */
import Link from "next/link";
import { SUPPORT_EMAIL } from "@/lib/legal";
import {
  legalDateClass,
  legalH2Class as h2Class,
  legalLinkClass as linkClass,
  legalListClass as listClass,
  legalPageClass,
  legalTitleClass,
} from "./styles";

export const REFUND_POLICY_LAST_UPDATED = "December 12, 2026";
export const REFUND_WINDOW_DAYS = 14;

/** `textsAvailable`: whether SealSend can send texts today. Top-ups are only sold while it can. */
export function RefundPolicy({ textsAvailable }: { textsAvailable: boolean }) {
  const supportLink = <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>{SUPPORT_EMAIL}</a>;
  return (
    <div className={legalPageClass}>
      <h1 className={legalTitleClass}>Refund Policy</h1>
      <p className={legalDateClass}>Last updated: {REFUND_POLICY_LAST_UPDATED}</p>

      <div className="prose prose-neutral max-w-none space-y-6">
        <section>
          <p>We want you to be happy with SealSend. This page explains when you can get your money back. It is part of our <Link href="/terms" className={linkClass}>Terms of Service</Link>.</p>
        </section>

        <section>
          <h2 className={h2Class}>Event Pass</h2>
          <p>You can get a full refund of an Event Pass within {REFUND_WINDOW_DAYS} days of buying it, as long as no invitations have been sent for that event yet. Once invitations have gone out, the Event Pass can&apos;t be refunded. After a refund, the event goes back to the Free plan limits.</p>
        </section>

        <section>
          <h2 className={h2Class}>SealSend Pro</h2>
          <ul className={listClass}>
            <li>You can get a full refund within {REFUND_WINDOW_DAYS} days of your first Pro purchase.</li>
            <li>You can also get a full refund within {REFUND_WINDOW_DAYS} days of a yearly renewal charge.</li>
            <li>After {REFUND_WINDOW_DAYS} days, we don&apos;t give refunds for the rest of the year. Instead, cancel in Settings &gt; Manage billing to stop the next renewal. Pro stays active until the end of the year you paid for.</li>
          </ul>
        </section>

        {textsAvailable && (
        <section>
          <h2 className={h2Class}>SMS top-ups</h2>
          <p>An unused SMS top-up can be refunded within {REFUND_WINDOW_DAYS} days of buying it. Once any of its messages have been sent, it can&apos;t be refunded.</p>
        </section>
        )}

        <section>
          <h2 className={h2Class}>How to ask for a refund</h2>
          <p>Email {supportLink} from the email address on your account. Tell us which purchase it is (the event name, or Pro) and the date you paid. Please don&apos;t send card details.</p>
          <p>We reply within two business days. Approved refunds go back to the original payment method through Stripe and usually arrive within 5 to 10 business days, depending on your bank.</p>
        </section>

        <section>
          <h2 className={h2Class}>Charges you don&apos;t recognise</h2>
          <p>If you see a charge you don&apos;t recognise or think is wrong, email {supportLink} before you contact your bank. We can usually sort it out faster. See the chargebacks section of our <Link href="/terms" className={linkClass}>Terms of Service</Link>.</p>
        </section>

        <section>
          <h2 className={h2Class}>Your legal rights</h2>
          <p>This policy does not take away any refund rights you have under consumer protection law where you live.</p>
        </section>
      </div>
    </div>
  );
}
