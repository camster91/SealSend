import { notFound } from "next/navigation";
import { RefundPolicy } from "@/components/marketing/legal/RefundPolicy";
import { BETA_MODE } from "@/lib/constants";
import { createMetadata } from "@/lib/metadata";
import { isTwilioConfigured } from "@/lib/twilio";

// Draft refund policy for the paid launch (see the review note in RefundPolicy.tsx).
// Nothing is sold during the beta, so the page does not exist until BETA_MODE is off.
export const metadata = createMetadata({
  title: "Refund Policy - SealSend",
  description: "When you can get a refund for an Event Pass or SealSend Pro, and how to ask for one.",
  path: "/refunds",
});

export default function RefundsPage() {
  if (BETA_MODE) notFound();
  return <RefundPolicy textsAvailable={isTwilioConfigured()} />;
}
