import FaqList, { type Faq } from "@/components/marketing/FaqList";
import { BETA_MODE, EVENT_PASS } from "@/lib/constants";
import { SUPPORT_EMAIL } from "@/lib/legal";
import { EVENT_PASS_PRICE, PRO_GUESTS, PRO_PRICE, SMS_TOP_UP_LABEL } from "@/lib/pricing-copy";

const betaFaqs = [
  {
    question: "What is included in the free beta?",
    answer:
      "One active event for up to 100 guests: the invitation, replies, guest list, co-hosts and check-in.",
  },
  {
    question: "What about my second event?",
    answer:
      "You can have one active event at a time. When it's over, archive it and start the next one for free.",
  },
  {
    question: "Will I be charged during the beta?",
    answer:
      "No. Paid checkout is disabled, and SealSend does not ask for a payment card.",
  },
  {
    question: "How do guests get the invitation?",
    answer:
      "SealSend can email your guests, or you can share your event link yourself. It doesn't send text messages yet.",
  },
  {
    question: "Do guests need an account or app?",
    answer:
      "No. They open the link and reply.",
  },
];

const paidFaqs = (textsAvailable: boolean): Faq[] => [
  {
    question: "What is the difference between an event upgrade and annual Pro?",
    answer:
      `An Event Pass is a one-time upgrade for a single event (${EVENT_PASS_PRICE} USD): up to ${EVENT_PASS.guestsPerEvent} guests, ${textsAvailable ? `${EVENT_PASS.smsSegmentsIncluded} SMS segments (add ${SMS_TOP_UP_LABEL} if you need them), ` : ""}every event feature, and no SealSend badge. Annual Pro (${PRO_PRICE} USD a year) covers unlimited events for one year, with up to ${PRO_GUESTS} guests per event.`,
  },
  {
    question: "What happens when I hit my event or guest limit?",
    answer:
      "SealSend stops new guests or responses at the event's limit. You can upgrade that event, or use annual Pro for the highest capacity.",
  },
  {
    question: "Does canceling Pro change event upgrades I already purchased?",
    answer:
      "No. An event with its own Event Pass (or an earlier one-time upgrade) keeps its capacity after annual Pro ends.",
  },
  {
    question: "How many events can I create for free?",
    answer:
      "A free account has one active event at a time, for up to 50 guests, with email invitations. When it is over, archive it to start the next one. Annual Pro allows unlimited events during the active subscription.",
  },
  {
    question: "What payment methods do you accept?",
    answer:
      "Checkout is securely processed by Stripe. The payment methods shown at checkout depend on the methods enabled for SealSend's Stripe account.",
  },
  {
    question: "Does Pro renew automatically? How do I cancel?",
    answer:
      "Yes. Pro renews every year until you cancel, and we email you a reminder before each renewal. Cancel any time in Settings > Manage billing. Pro stays active until the end of the year you paid for, and you won't be charged again.",
  },
  {
    question: "Can I get a refund?",
    answer:
      `An Event Pass can be refunded within 14 days of purchase if no invitations have been sent for that event. Pro can be refunded within 14 days of your first purchase or of a renewal. ${textsAvailable ? "SMS top-ups can't be refunded once they're used. " : ""}Email ${SUPPORT_EMAIL} to ask, and see our refund policy at sealsend.app/refunds for the details.`,
  },
  {
    question: "What currency are prices in? Do I pay tax?",
    answer:
      "Prices are in US dollars (USD). Taxes may apply depending on where you live. If your card is in another currency, your bank sets the exchange rate and may add a fee.",
  },
  ...(textsAvailable
    ? [{
        question: "Do Event Pass SMS credits expire?",
        answer:
          "No. SMS credits from an Event Pass, and any top-ups you add, stay with the event they were bought for. They can't be moved to another event.",
      }]
    : []),
];

/**
 * The pricing questions for the beta or the paid launch; the page and its FAQ JSON-LD both use this list.
 * Texts are mentioned only while SealSend can send them (`textsAvailable`).
 */
export function pricingFaqs(betaMode: boolean, textsAvailable: boolean): Faq[] {
  return betaMode ? betaFaqs : paidFaqs(textsAvailable);
}

export function PricingFAQ({ faqs }: { faqs: Faq[] }) {
  return (
    <FaqList faqs={faqs} title={BETA_MODE ? "About the beta" : "Pricing questions"}>
      Still have a question?{" "}
      <a href="mailto:support@sealsend.app" className="font-semibold text-ink underline underline-offset-4">
        Email support@sealsend.app
      </a>
      {!BETA_MODE && (
        <>
          {" "}or read our{" "}
          <a href="/refunds" className="font-semibold text-ink underline underline-offset-4">
            refund policy
          </a>
          .
        </>
      )}
    </FaqList>
  );
}
