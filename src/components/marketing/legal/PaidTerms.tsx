/*
 * DRAFT FOR OWNER / LEGAL REVIEW — not yet shown on the live site.
 *
 * These are the Terms of Service for the paid launch. The terms page shows them only
 * when BETA_MODE is false; while the beta runs it keeps the beta terms. Before turning
 * paid plans on, the owner (and ideally a lawyer) must confirm the choices below:
 * renewal reminder before each Pro renewal (turn on Stripe's upcoming-renewal emails),
 * 30 days' notice of Pro price changes, the chargeback handling, the pro-rated refund
 * when we close an account that did nothing wrong, and the liability cap (fees paid in
 * the 12 months before the claim, at least USD $100). Taxes are worded so they stay true
 * whether or not Stripe Tax (STRIPE_AUTOMATIC_TAX) is turned on.
 */
import Link from "next/link";
import { EVENT_PASS, SMS_TOP_UP } from "@/lib/constants";
import { SENDER_LEGAL_NAME, SENDER_POSTAL_ADDRESS, SUPPORT_EMAIL } from "@/lib/legal";
import { EVENT_PASS_PRICE, FREE_GUESTS, PRO_GUESTS, PRO_PRICE, SMS_TOP_UP_PRICE } from "@/lib/pricing-copy";
import {
  legalDateClass,
  legalH2Class as h2Class,
  legalLinkClass as linkClass,
  legalListClass as listClass,
  legalPageClass,
  legalTitleClass,
} from "./styles";

export const PAID_TERMS_LAST_UPDATED = "December 12, 2026";

/** `textsAvailable`: whether SealSend can send texts today. The terms only sell texts while it can. */
export function PaidTerms({ textsAvailable }: { textsAvailable: boolean }) {
  const supportLink = <a href={`mailto:${SUPPORT_EMAIL}`} className={linkClass}>{SUPPORT_EMAIL}</a>;
  return (
    <div className={legalPageClass}>
      <h1 className={legalTitleClass}>Terms of Service</h1>
      <p className={legalDateClass}>Last updated: {PAID_TERMS_LAST_UPDATED}</p>

      <div className="prose prose-neutral max-w-none space-y-6">
        <section>
          <h2 className={h2Class}>1. Who we are</h2>
          <p>SealSend is run by Cameron Ashley, operating as {SENDER_LEGAL_NAME}, in Ontario, Canada. In these terms, &quot;we&quot; and &quot;us&quot; mean {SENDER_LEGAL_NAME}. Our mailing address is {SENDER_POSTAL_ADDRESS}. You can reach us at {supportLink}.</p>
          <p>By using SealSend (&quot;the Service&quot;), you agree to these terms. If you do not agree, please do not use it.</p>
        </section>

        <section>
          <h2 className={h2Class}>2. What the Service is</h2>
          <p>SealSend lets you create digital invitations, share them with a link or send them to guests, and collect RSVPs. We work to keep it running well, but it is offered &quot;as is&quot;, with no promise that it will always be available or free of errors. Features and limits may change over time.</p>
        </section>

        <section>
          <h2 className={h2Class}>3. Your account</h2>
          <p>You must be at least 16 years old. Give us accurate information and keep your sign-in secure. You are responsible for what happens under your account.</p>
        </section>

        <section>
          <h2 className={h2Class}>4. Plans and prices</h2>
          <p>All prices are in US dollars (USD). The current plans are:</p>
          <ul className={listClass}>
            <li><strong>Free:</strong> one active event for up to {FREE_GUESTS} guests, with no charge.</li>
            <li><strong>Event Pass:</strong> {EVENT_PASS_PRICE} USD, paid once for one event. It covers up to {EVENT_PASS.guestsPerEvent} guests{textsAvailable && <> and {EVENT_PASS.smsSegmentsIncluded} SMS segments</>} for that event.</li>
            {textsAvailable && <li><strong>SMS top-up:</strong> {SMS_TOP_UP_PRICE} USD for {SMS_TOP_UP.segments} more SMS segments for an event that has an Event Pass.</li>}
            <li><strong>SealSend Pro:</strong> {PRO_PRICE} USD a year, renewing automatically. It covers unlimited events with up to {PRO_GUESTS} guests each.</li>
          </ul>
          <p>The <Link href="/pricing" className={linkClass}>pricing page</Link> lists what each plan includes. We show you the price before you pay.</p>
        </section>

        <section>
          <h2 className={h2Class}>5. Event Pass{textsAvailable && " and SMS top-ups"}</h2>
          <p>An Event Pass is a one-time payment for a single event. It is not a subscription and does not renew. It stays with the event you bought it for and cannot be moved to another event.{textsAvailable && " SMS segments from an Event Pass, and any top-ups you add, also stay with that event."}</p>
        </section>

        <section>
          <h2 className={h2Class}>6. SealSend Pro renews every year</h2>
          <ul className={listClass}>
            <li>Pro is a yearly subscription. It renews automatically at the end of each year, and we charge the payment method on file at the price in effect then, until you cancel.</li>
            <li>We email you a reminder before each renewal.</li>
            <li>You can cancel at any time in Settings &gt; Manage billing. Cancelling stops the next renewal. Pro stays active until the end of the year you already paid for, and then your account moves to the Free plan.</li>
            <li>Cancelling does not give a refund for the rest of the year, except as our <Link href="/refunds" className={linkClass}>Refund Policy</Link> says.</li>
            <li>Events that have their own Event Pass keep it after Pro ends.</li>
          </ul>
        </section>

        <section>
          <h2 className={h2Class}>7. Payments</h2>
          <p>Payments are processed by Stripe. Your card details go straight to Stripe; we never see or store your full card number. By buying a plan, you allow us (through Stripe) to charge your payment method for one-time purchases and, for Pro, for each renewal until you cancel.</p>
          <p>If a renewal payment fails, Stripe may try again. If it still cannot be collected, we may end Pro and move your account to the Free plan.</p>
        </section>

        <section>
          <h2 className={h2Class}>8. Taxes and currency</h2>
          <p>Prices are in USD and do not include taxes. Taxes may apply depending on where you live. You are responsible for any taxes on your purchase that we do not collect. If your payment method uses another currency, your bank sets the exchange rate and may charge a fee.</p>
        </section>

        <section>
          <h2 className={h2Class}>9. Price changes</h2>
          <p>We may change our prices. A change never affects an Event Pass or top-up you have already bought, or a Pro year you have already paid for. For Pro, we will email you at least 30 days before a new price applies to your next renewal, so you can cancel first if you do not want to continue.</p>
        </section>

        <section>
          <h2 className={h2Class}>10. Refunds</h2>
          <p>When you can get a refund, and how to ask for one, is explained in our <Link href="/refunds" className={linkClass}>Refund Policy</Link>, which is part of these terms.</p>
        </section>

        <section>
          <h2 className={h2Class}>11. Chargebacks</h2>
          <p>If something is wrong with a charge, please email {supportLink} first. We can usually fix billing problems faster than a bank dispute. If you dispute a charge with your bank or card issuer, we may pause the paid features on the account or event involved while the dispute is open. If the dispute is decided in your favour, the plan you disputed ends. If it is decided in ours, we restore what you paid for.</p>
        </section>

        <section>
          <h2 className={h2Class}>12. Open source and our brand</h2>
          <p>SealSend&apos;s code is open source under the GNU AGPL-3.0 licence. The licence text and source code are linked in the site footer, and the licence is what governs your use of the code. The AGPL does not give you any right to use the SealSend name or logo. You keep ownership of the content you put into the Service, and you let us store and show it as needed to run the Service for you.</p>
        </section>

        <section>
          <h2 className={h2Class}>13. Rules for using SealSend</h2>
          <p>You agree that you will:</p>
          <ul className={listClass}>
            <li>Only email or text people you have permission to contact, or people you already have a relationship with, as anti-spam laws (including Canada&apos;s CASL) require.</li>
            <li>Not send spam or unwanted messages.</li>
            <li>Follow all anti-spam and privacy laws that apply to you.</li>
            <li>Respect unsubscribes. If a guest unsubscribes, do not try to contact them again through SealSend.</li>
            <li>Stay within the sending limit of 300 guest emails per account in any rolling 24 hours.</li>
            <li>Not use the Service for anything illegal, harmful, hateful or misleading, and not pretend to be someone else.</li>
          </ul>
        </section>

        <section>
          <h2 className={h2Class}>14. Guest data you upload</h2>
          <p>You decide what guest information to upload, and you are responsible for having the right to do so and to contact those guests. We handle guest data for you, to run the Service. See our <Link href="/privacy" className={linkClass}>Privacy Policy</Link> for details.</p>
          <p>You agree to cover (indemnify) us for claims, losses and costs that come from your misuse of the Service or from guest data you uploaded or contacted without permission.</p>
        </section>

        <section>
          <h2 className={h2Class}>15. Suspending or ending accounts</h2>
          <p>We can suspend or close an account that breaks these rules or puts the Service or other people at risk. If we close your account, or stop offering the Service, when you have not broken these terms, we will refund the unused part of any Pro year you paid for.</p>
          <p>You can ask us to delete your account at any time from Settings, or write to {supportLink}. Cancel Pro before deleting your account. We complete a deletion request within 7 days, as explained in the Privacy Policy. We may keep limited records where the law or security requires it, such as billing records and opt-out lists.</p>
        </section>

        <section>
          <h2 className={h2Class}>16. Limits on our responsibility</h2>
          <p>To the fullest extent the law allows, we are not responsible for indirect or consequential losses, such as lost events, lost guests or lost profits. Our total liability to you for anything related to the Service is limited to the greater of (a) the fees you paid us in the 12 months before the event that led to the claim, or (b) USD $100. Nothing in these terms limits rights you have under law that cannot be limited, including consumer protection law.</p>
        </section>

        <section>
          <h2 className={h2Class}>17. Governing law</h2>
          <p>These terms are governed by the laws of Ontario and the federal laws of Canada that apply there. Any dispute will be handled in the courts of Toronto, Ontario, unless the consumer protection law where you live gives you the right to go to your local courts.</p>
        </section>

        <section>
          <h2 className={h2Class}>18. Changes to these terms</h2>
          <p>We may update these terms. We will change the date at the top. For important changes, we will also email you before they take effect. If you keep using the Service after a change, you accept the new terms. If you do not agree to a change, you can cancel Pro before your next renewal.</p>
        </section>

        <section>
          <h2 className={h2Class}>19. Contact</h2>
          <p>Questions? Email {supportLink} or write to {SENDER_LEGAL_NAME}, {SENDER_POSTAL_ADDRESS}.</p>
        </section>
      </div>
    </div>
  );
}
