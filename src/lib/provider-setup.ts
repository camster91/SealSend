/**
 * Sets up Mailgun, Twilio, Stripe and OpenAI from the one key the platform owner
 * pastes on Settings > Email, SMS, payments and AI: finds the sending domain and
 * phone number, and makes the webhooks, price and customer portal.
 */
import Stripe from "stripe";
import { PRO_ANNUAL } from "@/lib/constants";
import type { SettingsMap, SettingsPlan } from "@/lib/provider-settings";

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

/** Something only the owner can fix or pick. The message is shown on the page. */
export class ProviderSetupError extends Error {
  constructor(message: string, readonly choose?: { key: string; options: string[] }) {
    super(message);
  }
}

const TIMEOUT_MS = 10_000;
const DEFAULT_AI_MODEL = "gpt-5-mini";

async function getJson<T>(service: string, url: string, authorization: string, rejected: string, fetchImpl: FetchLike): Promise<T> {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  } catch {
    throw new ProviderSetupError(`${service} didn't answer. Please try again.`);
  }
  if (response.status === 401 || response.status === 403) throw new ProviderSetupError(rejected);
  if (!response.ok) throw new ProviderSetupError(`${service} had a problem (${response.status}). Please try again.`);
  return (await response.json()) as T;
}

const basic = (user: string, password: string) => `Basic ${btoa(`${user}:${password}`)}`;

function pick(key: string, options: string[], none: string, several: string): string {
  if (options.length === 0) throw new ProviderSetupError(none);
  if (options.length > 1) throw new ProviderSetupError(several, { key, options });
  return options[0];
}

/** Fills in what the owner left out, by asking the service their new key belongs to. */
export async function findMissingSettings(typed: SettingsMap, current: SettingsMap, fetchImpl: FetchLike = fetch): Promise<SettingsMap> {
  const found: SettingsMap = {};
  const next = { ...current, ...typed };

  if (typed.MAILGUN_API_KEY && !next.MAILGUN_DOMAIN) {
    const { items = [] } = await getJson<{ items?: { name: string; state?: string }[] }>(
      "Mailgun", "https://api.mailgun.net/v4/domains?limit=100", basic("api", typed.MAILGUN_API_KEY),
      "Mailgun didn't accept that key. Use a Mailgun API key, not a domain sending key.", fetchImpl,
    );
    const domains = items.filter((item) => item.state === "active" && !/^sandbox.*\.mailgun\.org$/.test(item.name)).map((item) => item.name);
    found.MAILGUN_DOMAIN = pick("MAILGUN_DOMAIN", domains, "Mailgun has no verified domain yet. Add your domain in Mailgun first.", "Pick the domain to send from.");
  }
  const domain = found.MAILGUN_DOMAIN ?? next.MAILGUN_DOMAIN;
  if (next.MAILGUN_API_KEY && domain && !next.FROM_EMAIL) found.FROM_EMAIL = `SealSend <hello@${domain}>`;

  if (next.TWILIO_ACCOUNT_SID && next.TWILIO_AUTH_TOKEN && !next.TWILIO_FROM_NUMBER && !next.TWILIO_MESSAGING_SERVICE_SID) {
    const { incoming_phone_numbers: numbers = [] } = await getJson<{ incoming_phone_numbers?: { phone_number: string; capabilities?: { sms?: boolean } }[] }>(
      "Twilio", `https://api.twilio.com/2010-04-01/Accounts/${next.TWILIO_ACCOUNT_SID}/IncomingPhoneNumbers.json?PageSize=100`,
      basic(next.TWILIO_ACCOUNT_SID, next.TWILIO_AUTH_TOKEN), "Twilio didn't accept that Account SID and Auth Token.", fetchImpl,
    );
    const texting = numbers.filter((number) => number.capabilities?.sms !== false).map((number) => number.phone_number);
    found.TWILIO_FROM_NUMBER = pick("TWILIO_FROM_NUMBER", texting, "Twilio has no phone number that can text yet. Get one in Twilio first.", "Pick the number to text from.");
  }

  if (typed.OPENAI_API_KEY) {
    await getJson("OpenAI", "https://api.openai.com/v1/models", `Bearer ${typed.OPENAI_API_KEY}`, "OpenAI didn't accept that key.", fetchImpl);
    if (!next.AI_MODEL && !process.env.AI_MODEL) found.AI_MODEL = DEFAULT_AI_MODEL;
  }
  return found;
}

/** Every event src/app/api/webhooks/stripe/route.ts handles. */
export const STRIPE_WEBHOOK_EVENTS = [
  "checkout.session.completed",
  "checkout.session.async_payment_succeeded",
  "customer.subscription.updated",
  "customer.subscription.deleted",
  "invoice.payment_failed",
  "invoice.paid",
  "charge.refunded",
  "charge.dispute.created",
  "charge.dispute.closed",
] as const satisfies readonly Stripe.WebhookEndpointCreateParams.EnabledEvent[];

export type StripeSetupApi = Pick<Stripe, "prices" | "webhookEndpoints" | "billingPortal">;

const PRO_LOOKUP_KEY = "sealsend_pro_yearly";
const PRO_CENTS = Math.round(PRO_ANNUAL.price * 100);

async function setUpStripe(stripe: StripeSetupApi, siteUrl: string): Promise<SettingsMap> {
  const { data: prices } = await stripe.prices.list({ lookup_keys: [PRO_LOOKUP_KEY], active: true, limit: 1 });
  const price = prices[0]?.unit_amount === PRO_CENTS ? prices[0] : await stripe.prices.create({
    currency: "usd",
    unit_amount: PRO_CENTS,
    recurring: { interval: PRO_ANNUAL.interval },
    lookup_key: PRO_LOOKUP_KEY,
    transfer_lookup_key: true,
    product_data: { name: PRO_ANNUAL.name },
  });
  const portal = await stripe.billingPortal.configurations.create({
    business_profile: { privacy_policy_url: `${siteUrl}/privacy`, terms_of_service_url: `${siteUrl}/terms` },
    features: {
      customer_update: { enabled: true, allowed_updates: ["email", "address"] },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: true, mode: "at_period_end" },
    },
  });
  // Last, so nothing after it can fail and leave a webhook whose signing secret was never saved.
  const webhook = await stripe.webhookEndpoints.create({
    url: `${siteUrl}/api/webhooks/stripe`,
    description: "SealSend payments",
    enabled_events: [...STRIPE_WEBHOOK_EVENTS],
  });
  if (!webhook.secret) throw new Error("Stripe made no signing secret.");
  return {
    STRIPE_PRO_YEARLY_PRICE_ID: price.id,
    STRIPE_PORTAL_CONFIGURATION_ID: portal.id,
    STRIPE_WEBHOOK_ID: webhook.id,
    STRIPE_WEBHOOK_SECRET: webhook.secret,
  };
}

/** What the Mailgun webhook route handles: deliveries, bounces, complaints and unsubscribes. */
const MAILGUN_WEBHOOKS = ["delivered", "permanent_fail", "temporary_fail", "complained", "unsubscribed"];

async function setUpMailgunWebhooks(key: string, domain: string, siteUrl: string, fetchImpl: FetchLike): Promise<SettingsMap> {
  const authorization = basic("api", key);
  const { http_signing_key: signingKey } = await getJson<{ http_signing_key?: string }>(
    "Mailgun", "https://api.mailgun.net/v5/accounts/http_signing_key", authorization, "Mailgun refused the signing key.", fetchImpl,
  );
  if (!signingKey) throw new Error("Mailgun returned no signing key.");
  const url = `${siteUrl}/api/webhooks/mailgun`;
  const base = `https://api.mailgun.net/v3/domains/${encodeURIComponent(domain)}/webhooks`;
  const { webhooks = {} } = await getJson<{ webhooks?: Record<string, { urls?: string[] } | null> }>(
    "Mailgun", base, authorization, "Mailgun refused the webhooks.", fetchImpl,
  );
  for (const id of MAILGUN_WEBHOOKS) {
    const urls = webhooks[id]?.urls ?? [];
    if (urls.includes(url)) continue;
    const form = new FormData();
    // Mailgun replaces the whole list, so keep any address that is already there.
    if (urls.length === 0) form.set("id", id);
    for (const item of [...urls, url]) form.append("url", item);
    const response = await fetchImpl(urls.length ? `${base}/${id}` : base, {
      method: urls.length ? "PUT" : "POST",
      headers: { Authorization: authorization },
      body: form,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) throw new Error(`Mailgun webhook ${id} returned ${response.status}`);
  }
  return { MAILGUN_WEBHOOK_SIGNING_KEY: signingKey };
}

export type SetupOptions = { siteUrl: string; fetchImpl?: FetchLike; stripeFor?: (key: string) => StripeSetupApi };
const stripeClient = (key: string): StripeSetupApi => new Stripe(key);

/** Makes what a new key needs on the service's side. Returns the automatic settings to save with it. */
export async function setUpProviders(
  plan: SettingsPlan,
  { siteUrl, fetchImpl = fetch, stripeFor = stripeClient }: SetupOptions,
): Promise<{ values: SettingsMap; warning?: string }> {
  const values: SettingsMap = {};
  let warning: string | undefined;

  if (plan.upserts.TWILIO_ACCOUNT_SID || plan.upserts.TWILIO_AUTH_TOKEN) values.TWILIO_WEBHOOK_URL = `${siteUrl}/api/webhooks/twilio`;

  if ((plan.upserts.MAILGUN_API_KEY || plan.upserts.MAILGUN_DOMAIN) && plan.next.MAILGUN_API_KEY && plan.next.MAILGUN_DOMAIN) {
    try {
      Object.assign(values, await setUpMailgunWebhooks(plan.next.MAILGUN_API_KEY, plan.next.MAILGUN_DOMAIN, siteUrl, fetchImpl));
    } catch (error) {
      // Sending still works without it, for example with a domain sending key.
      console.error("[provider-setup] Mailgun webhooks failed", error instanceof Error ? error.message : "");
      warning = "Saved, but Mailgun didn't let SealSend track bounces. Use a full Mailgun API key to turn that on.";
    }
  }

  // Last: if Stripe refuses, nothing has been saved yet.
  if (plan.upserts.STRIPE_SECRET_KEY) {
    try {
      Object.assign(values, await setUpStripe(stripeFor(plan.upserts.STRIPE_SECRET_KEY), siteUrl));
    } catch (error) {
      console.error("[provider-setup] Stripe setup failed", error instanceof Stripe.errors.StripeError ? error.type : "");
      if (error instanceof Stripe.errors.StripeAuthenticationError) throw new ProviderSetupError("Stripe didn't accept that key.");
      throw new ProviderSetupError("Stripe couldn't be set up with that key. Check it's a full secret key and try again.");
    }
  }
  return { values, warning };
}

/** Removes a webhook SealSend made and no longer uses. A failure only leaves a spare one in Stripe. */
export async function removeStripeWebhook(settings: SettingsMap, stripeFor = stripeClient): Promise<void> {
  if (!settings.STRIPE_SECRET_KEY || !settings.STRIPE_WEBHOOK_ID) return;
  await stripeFor(settings.STRIPE_SECRET_KEY).webhookEndpoints.del(settings.STRIPE_WEBHOOK_ID).catch((error: unknown) => {
    console.warn("[provider-setup] an old Stripe webhook wasn't removed", error instanceof Stripe.errors.StripeError ? error.type : "");
  });
}
