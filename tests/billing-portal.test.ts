import assert from "node:assert/strict";
import test from "node:test";

import {
  automaticTaxCheckoutParams,
  blocksNewProCheckout,
  buildAnnualProCheckoutParams,
  buildBillingPortalParams,
  buildOrganizerCheckoutParams,
  canBuyEventPass,
  isAutomaticTaxEnabled,
  summarizeAccountPlan,
} from "../src/lib/billing";

const USER_ID = "7a7c1f66-48a8-44f6-a268-07ea1fe77b24";

function withEnv<T>(name: string, value: string | undefined, run: () => T): T {
  const previous = process.env[name];
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
  try {
    return run();
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test("billing portal returns to Settings for the stored customer", () => {
  assert.deepEqual(
    buildBillingPortalParams({ customerId: "cus_123", siteUrl: "https://sealsend.app/" }),
    { customer: "cus_123", return_url: "https://sealsend.app/settings" },
  );
  assert.throws(() => buildBillingPortalParams({ customerId: " ", siteUrl: "https://sealsend.app" }), /customer/);
});

test("Pro checkout reuses an existing Stripe customer instead of sending the email", () => {
  const params = buildAnnualProCheckoutParams({
    userId: USER_ID,
    userEmail: "host@example.com",
    customerId: "cus_123",
    priceId: "price_pro_annual",
    siteUrl: "https://sealsend.app",
  });
  assert.equal(params.customer, "cus_123");
  assert.equal(params.customer_email, undefined);
  assert.equal(params.success_url, "https://sealsend.app/dashboard?subscribed=pro");

  const fresh = buildAnnualProCheckoutParams({ userId: USER_ID, userEmail: "host@example.com", customerId: null, priceId: "price_pro_annual", siteUrl: "https://sealsend.app" });
  assert.equal(fresh.customer, undefined);
  assert.equal(fresh.customer_email, "host@example.com");
});

test("a live Pro subscription blocks a second Pro checkout", () => {
  assert.equal(blocksNewProCheckout({ tier: "pro_annual", status: "active" }), true);
  assert.equal(blocksNewProCheckout({ tier: "pro_annual", status: "trialing" }), true);
  assert.equal(blocksNewProCheckout({ tier: "pro_annual", status: "past_due" }), true);
  assert.equal(blocksNewProCheckout({ tier: "pro_annual", status: "canceled" }), false);
  assert.equal(blocksNewProCheckout({ tier: "free", status: "active" }), false);
  assert.equal(blocksNewProCheckout(null), false);
});

test("Event Pass is not sold to Pro accounts; beta and free behaviour is unchanged", () => {
  assert.equal(canBuyEventPass("pro_annual"), false);
  assert.equal(canBuyEventPass("free"), true);
  assert.equal(canBuyEventPass("beta"), true);
});

test("plan summary shows renewal, cancellation and portal access", () => {
  const row = {
    tier: "pro_annual",
    status: "active",
    current_period_end: "2027-12-12T00:00:00.000Z",
    stripe_customer_id: "cus_123",
    stripe_subscription_id: "sub_123",
  };

  const renewing = summarizeAccountPlan({ accountPlan: "pro_annual", subscription: row, billingConfigured: true });
  assert.deepEqual(renewing, {
    plan: "pro_annual",
    label: "SealSend Pro",
    status: "active",
    periodEnd: "2027-12-12T00:00:00.000Z",
    cancelAtPeriodEnd: null,
    canManageBilling: true,
  });

  const cancelling = summarizeAccountPlan({
    accountPlan: "pro_annual",
    subscription: { ...row, current_period_end: new Date("2027-12-12T00:00:00.000Z") },
    live: { periodEnd: "2027-12-13T00:00:00.000Z", cancelAtPeriodEnd: true },
    billingConfigured: true,
  });
  assert.equal(cancelling.periodEnd, "2027-12-13T00:00:00.000Z");
  assert.equal(cancelling.cancelAtPeriodEnd, true);

  const unconfigured = summarizeAccountPlan({ accountPlan: "pro_annual", subscription: row, billingConfigured: false });
  assert.equal(unconfigured.canManageBilling, false);
});

test("plan summary for free, beta and ended plans", () => {
  const free = summarizeAccountPlan({ accountPlan: "free", subscription: null, billingConfigured: true });
  assert.equal(free.label, "Free");
  assert.equal(free.status, null);
  assert.equal(free.periodEnd, null);
  assert.equal(free.canManageBilling, false);

  const beta = summarizeAccountPlan({ accountPlan: "beta", subscription: null, billingConfigured: false });
  assert.equal(beta.label, "Free beta");

  // A cancelled Pro customer can still open the portal for invoices, but no period is shown.
  const ended = summarizeAccountPlan({
    accountPlan: "free",
    subscription: { tier: "pro_annual", status: "canceled", current_period_end: "2026-01-01T00:00:00.000Z", stripe_customer_id: "cus_123" },
    billingConfigured: true,
  });
  assert.equal(ended.status, "canceled");
  assert.equal(ended.periodEnd, null);
  assert.equal(ended.canManageBilling, true);
});

test("STRIPE_AUTOMATIC_TAX turns on Stripe Tax and address collection only when 'true'", () => {
  assert.equal(isAutomaticTaxEnabled({}), false);
  assert.equal(isAutomaticTaxEnabled({ STRIPE_AUTOMATIC_TAX: "false" }), false);
  assert.equal(isAutomaticTaxEnabled({ STRIPE_AUTOMATIC_TAX: " TRUE " }), true);
  assert.deepEqual(automaticTaxCheckoutParams({}, {}), {});
  assert.deepEqual(automaticTaxCheckoutParams({}, { STRIPE_AUTOMATIC_TAX: "true" }), {
    automatic_tax: { enabled: true },
    billing_address_collection: "required",
  });
  assert.deepEqual(automaticTaxCheckoutParams({ hasCustomer: true }, { STRIPE_AUTOMATIC_TAX: "true" }).customer_update, { address: "auto", name: "auto" });
});

test("checkout builders add Stripe Tax when the flag is on", () => {
  withEnv("STRIPE_AUTOMATIC_TAX", "true", () => {
    const pro = buildAnnualProCheckoutParams({ userId: USER_ID, customerId: "cus_123", priceId: "price_pro_annual", siteUrl: "https://sealsend.app" });
    assert.deepEqual(pro.automatic_tax, { enabled: true });
    assert.equal(pro.billing_address_collection, "required");
    assert.deepEqual(pro.customer_update, { address: "auto", name: "auto" });

    const organizer = buildOrganizerCheckoutParams({ organizationId: USER_ID, userId: USER_ID, plan: "solo", priceId: "price_solo", siteUrl: "https://sealsend.app" });
    assert.deepEqual(organizer.automatic_tax, { enabled: true });
    assert.equal(organizer.customer_update, undefined);
  });
  withEnv("STRIPE_AUTOMATIC_TAX", undefined, () => {
    const pro = buildAnnualProCheckoutParams({ userId: USER_ID, priceId: "price_pro_annual", siteUrl: "https://sealsend.app" });
    assert.equal(pro.automatic_tax, undefined);
    assert.equal(pro.billing_address_collection, undefined);
  });
});
