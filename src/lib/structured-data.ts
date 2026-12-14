import { BETA_MODE, PUBLIC_PRICING_PLANS } from "@/lib/constants";
import { defaultDescription, SITE_NAME, SITE_URL } from "@/lib/metadata";

type PublicPlanId = (typeof PUBLIC_PRICING_PLANS)[number]["id"];

/**
 * How each paid plan is billed, for search engines: Event Pass is a one-time price per
 * event, Pro renews every year (ISO 8601 duration P1Y, UN/CEFACT unit code ANN).
 */
function planPriceSpecification(id: PublicPlanId, price: string) {
  if (id === "event_pass") {
    return {
      "@type": "UnitPriceSpecification",
      price,
      priceCurrency: "USD",
      referenceQuantity: { "@type": "QuantitativeValue", value: 1, unitText: "event" },
    };
  }
  if (id === "pro_annual") {
    return {
      "@type": "UnitPriceSpecification",
      price,
      priceCurrency: "USD",
      billingDuration: "P1Y",
      unitCode: "ANN",
      unitText: "year",
    };
  }
  return undefined;
}

/** SoftwareApplication JSON-LD with one Offer per public plan, priced from the billing constants. */
export function softwareApplicationJsonLd(betaMode: boolean = BETA_MODE) {
  const offers = betaMode
    ? [
        {
          "@type": "Offer",
          name: "Free Beta",
          price: "0.00",
          priceCurrency: "USD",
          description: "Free during beta: one active event with up to 100 guests.",
          url: `${SITE_URL}/pricing`,
        },
      ]
    : PUBLIC_PRICING_PLANS.map((plan) => {
        const price = plan.price.toFixed(2);
        const priceSpecification = planPriceSpecification(plan.id, price);
        return {
          "@type": "Offer",
          name: plan.name,
          price,
          priceCurrency: "USD",
          description: plan.description,
          url: `${SITE_URL}/pricing`,
          ...(priceSpecification ? { priceSpecification } : {}),
        };
      });
  return {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: SITE_NAME,
    url: SITE_URL,
    description: defaultDescription(betaMode),
    applicationCategory: "BusinessApplication",
    operatingSystem: "Web browser",
    offers,
  };
}

export function breadcrumbJsonLd(items: { name: string; path: string }[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: `${SITE_URL}${item.path}`,
    })),
  };
}
