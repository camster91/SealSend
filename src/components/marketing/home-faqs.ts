import type { Faq } from "@/components/marketing/FaqList";
import { PAID_CAPACITY_ANSWER } from "@/lib/pricing-copy";

const guestsQuestion: Faq = {
  question: "Do my guests need to download anything?",
  answer: "No. They open a link and reply, with no account or app.",
};

const dataQuestion: Faq = {
  question: "Can I export or delete my data?",
  answer: "Yes. Export your guest list any time, or delete your account and events from settings.",
};

const betaHomeFaqs: Faq[] = [
  guestsQuestion,
  {
    question: "How do I send the invitation?",
    answer: "Add your guests' email addresses and SealSend emails each of them an invitation, or share your event link yourself in a group chat or message. SealSend doesn't send text messages yet.",
  },
  {
    question: "What about my second event?",
    answer: "You can have one active event at a time. When it's over, archive it and start the next one for free.",
  },
  dataQuestion,
  {
    question: "What happens after the beta?",
    answer: "Your beta event stays free. Paid plans open when the beta ends, and you'll get notice first.",
  },
];

const paidHomeFaqs = (textsAvailable: boolean): Faq[] => [
  guestsQuestion,
  {
    question: "How do I send the invitation?",
    answer: `Share your event link wherever you already talk, or have SealSend deliver it to your guests' inboxes.${textsAvailable ? " With an Event Pass or Pro you can also send it as a text message." : ""}`,
  },
  {
    question: "What about my second event?",
    answer: "A free account has one active event at a time. When it's over, archive it and start the next one, or choose Pro to run as many events as you like.",
  },
  dataQuestion,
  {
    question: "What does it cost?",
    answer: PAID_CAPACITY_ANSWER,
  },
];

/**
 * Home page questions for the beta or the paid launch; the page and its FAQ JSON-LD both use this list.
 * Texts are mentioned only while SealSend can send them (`textsAvailable`).
 */
export function homeFaqs(betaMode: boolean, textsAvailable: boolean): Faq[] {
  return betaMode ? betaHomeFaqs : paidHomeFaqs(textsAvailable);
}
