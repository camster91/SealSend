import type { Metadata } from "next";
import InvitationPlayground from "@/components/marketing/InvitationPlayground";
import Hero from "@/components/marketing/Hero";
import HowItWorks from "@/components/marketing/HowItWorks";
import UseCaseGrid from "@/components/marketing/UseCaseGrid";
import PricingTeaser from "@/components/marketing/PricingTeaser";
import FaqList, { faqJsonLd } from "@/components/marketing/FaqList";
import { homeFaqs } from "@/components/marketing/home-faqs";
import { JsonLd } from "@/components/marketing/JsonLd";
import { BETA_MODE } from "@/lib/constants";
import { DEFAULT_DESCRIPTION, DEFAULT_TITLE } from "@/lib/metadata";
import { softwareApplicationJsonLd } from "@/lib/structured-data";
import { isTwilioConfigured } from "@/lib/twilio";

export const metadata: Metadata = {
  title: { absolute: DEFAULT_TITLE },
  description: DEFAULT_DESCRIPTION,
  alternates: { canonical: "/" },
};

export default function Home() {
  const faqs = homeFaqs(BETA_MODE, isTwilioConfigured());
  return (
    <>
      <JsonLd data={[softwareApplicationJsonLd(), faqJsonLd(faqs)]} />
      <Hero />
      <InvitationPlayground />
      <HowItWorks />
      <UseCaseGrid />
      <PricingTeaser />
      <FaqList faqs={faqs} />
    </>
  );
}
