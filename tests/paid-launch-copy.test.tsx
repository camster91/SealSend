import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import sitemap from '../src/app/sitemap';
import { homeFaqs } from '../src/components/marketing/home-faqs';
import { PaidTerms } from '../src/components/marketing/legal/PaidTerms';
import { RefundPolicy } from '../src/components/marketing/legal/RefundPolicy';
import { PRICING_FAQS, pricingFaqs } from '../src/components/pricing/PricingFAQ';
import { BETA_MODE, EVENT_PASS, PRO_ANNUAL, PUBLIC_PRICING_PLANS } from '../src/lib/constants';
import { SUPPORT_EMAIL } from '../src/lib/legal';
import { BETA_DEFAULT_DESCRIPTION, DEFAULT_DESCRIPTION, PAID_DEFAULT_DESCRIPTION, defaultDescription } from '../src/lib/metadata';
import { PAID_CAPACITY_ANSWER } from '../src/lib/pricing-copy';
import { softwareApplicationJsonLd } from '../src/lib/structured-data';
import { BETA_CAPACITY_ANSWER, USE_CASES, capacityAnswer } from '../src/lib/use-case-content';

const read = (path: string) => readFile(path, 'utf8');
// Paid copy must not promise that tax is worked out at checkout until Stripe Tax is decided.
const taxAtCheckout = /taxes? (are|is) (calculated|shown|added) at checkout|calculated at checkout/i;
const text = (faqs: { question: string; answer: string }[]) => faqs.map(faq => `${faq.question} ${faq.answer}`).join('\n');

test('the live (beta) copy is unchanged and the flag picks each branch', () => {
  assert.equal(BETA_DEFAULT_DESCRIPTION, 'Create online invitations, share a link, collect every reply, and check guests in from your phone. Free beta: one event, up to 100 guests.');
  assert.equal(DEFAULT_DESCRIPTION, defaultDescription(BETA_MODE));
  assert.equal(defaultDescription(false), PAID_DEFAULT_DESCRIPTION);
  assert.doesNotMatch(PAID_DEFAULT_DESCRIPTION, /beta/i);

  assert.deepEqual(homeFaqs(true).map(faq => faq.question), [
    'Do my guests need to download anything?', 'How do I send the invitation?', 'What about my second event?',
    'Can I export or delete my data?', 'What happens after the beta?',
  ]);
  assert.doesNotMatch(text(homeFaqs(false)), /beta/i);
  assert.match(text(homeFaqs(false)), /archive/i);

  assert.equal(capacityAnswer(true), BETA_CAPACITY_ANSWER);
  assert.equal(capacityAnswer(false), PAID_CAPACITY_ANSWER);
  assert.doesNotMatch(PAID_CAPACITY_ANSWER, /beta/i);
  for (const useCase of Object.values(USE_CASES)) {
    for (const faq of useCase.faqs) assert.ok(faq.answer !== (BETA_MODE ? PAID_CAPACITY_ANSWER : BETA_CAPACITY_ANSWER), useCase.slug);
  }
  assert.equal(PRICING_FAQS, pricingFaqs(BETA_MODE));
});

test('paid copy takes its prices from the billing constants', () => {
  assert.match(PAID_CAPACITY_ANSWER, new RegExp(`\\$${EVENT_PASS.priceCents / 100} USD`));
  assert.ok(PAID_CAPACITY_ANSWER.includes(`$${PRO_ANNUAL.price.toFixed(2)} USD a year`));
  const faqs = text(pricingFaqs(false));
  assert.ok(faqs.includes(`$${PRO_ANNUAL.price.toFixed(2)}`));
  assert.ok(faqs.includes('$5'));
  const pro = PUBLIC_PRICING_PLANS.find(plan => plan.id === 'pro_annual')!;
  assert.equal(pro.price, PRO_ANNUAL.price, 'PUBLIC_PRICING_PLANS and PRO_ANNUAL disagree on the Pro price');
});

test('paid pricing FAQ answers refunds, renewal, currency and SMS credits', () => {
  const faqs = text(pricingFaqs(false));
  assert.match(faqs, /refund/i);
  assert.match(faqs, /\/refunds/);
  assert.match(faqs, /renews every year/i);
  assert.match(faqs, /Settings > Manage billing/);
  assert.match(faqs, /US dollars \(USD\)\. Taxes may apply/);
  assert.match(faqs, /SMS credits.*stay with the event/i);
  assert.doesNotMatch(faqs, taxAtCheckout);
  assert.doesNotMatch(faqs, /beta/i);
});

test('paid pricing notes say "Prices in USD. Taxes may apply." without promising tax at checkout', async () => {
  for (const file of ['src/app/(marketing)/pricing/page.tsx', 'src/components/pricing/PricingHeader.tsx']) {
    const source = await read(file);
    assert.match(source, /"Prices in USD\. Taxes may apply\."/, file);
    assert.doesNotMatch(source, taxAtCheckout, file);
  }
  const pricing = await read('src/app/(marketing)/pricing/page.tsx');
  assert.match(pricing, /createMetadata\(\{ title, description, path: "\/pricing" \}\)/);
});

test('structured data offers bill Pro yearly and Event Pass per event', () => {
  const beta = softwareApplicationJsonLd(true);
  assert.equal(beta.description, BETA_DEFAULT_DESCRIPTION);
  assert.deepEqual(beta.offers.map(offer => offer.name), ['Free Beta']);

  const paid = softwareApplicationJsonLd(false);
  assert.equal(paid.description, PAID_DEFAULT_DESCRIPTION);
  const byName = Object.fromEntries(paid.offers.map(offer => [offer.name, offer as Record<string, unknown>]));
  const pro = byName['SealSend Pro'].priceSpecification as Record<string, unknown>;
  assert.equal(pro['@type'], 'UnitPriceSpecification');
  assert.equal(pro.billingDuration, 'P1Y');
  assert.equal(pro.price, PRO_ANNUAL.price.toFixed(2));
  assert.equal(pro.priceCurrency, 'USD');
  const pass = byName['Event Pass'].priceSpecification as Record<string, unknown>;
  assert.equal(pass.price, (EVENT_PASS.priceCents / 100).toFixed(2));
  assert.deepEqual(pass.referenceQuantity, { '@type': 'QuantitativeValue', value: 1, unitText: 'event' });
  assert.equal(byName.Free.priceSpecification, undefined);
});

test('paid terms cover plans, renewal, payment, taxes, refunds, chargebacks and the liability cap', async () => {
  const html = renderToStaticMarkup(<PaidTerms />);
  for (const phrase of [
    'Last updated: December 12, 2026', 'US dollars (USD)', 'paid once for one event', 'renews automatically',
    'reminder before each renewal', 'Settings &gt; Manage billing', 'until the end of the year you already paid for',
    'processed by Stripe', 'Taxes may apply', 'at least 30 days before a new price', 'href="/refunds"', 'Chargebacks',
    'fees you paid us in the 12 months before', 'CAD $100', SUPPORT_EMAIL, 'Ontario',
  ]) assert.ok(html.includes(phrase), `paid terms must say: ${phrase}`);
  assert.doesNotMatch(html, /free beta|beta plan/i);
  assert.doesNotMatch(html, taxAtCheckout);
  assert.match(await read('src/components/marketing/legal/PaidTerms.tsx'), /DRAFT FOR OWNER \/ LEGAL REVIEW/);

  const page = await read('src/app/(marketing)/terms/page.tsx');
  assert.match(page, /if \(!BETA_MODE\) return <PaidTerms \/>;/);
  assert.match(page, /Last updated: October 6, 2026/);
});

test('refund policy covers each purchase and how to ask', async () => {
  const html = renderToStaticMarkup(<RefundPolicy />);
  for (const phrase of [
    'within 14 days of buying it, as long as no invitations have been sent', 'within 14 days of your first Pro purchase',
    'within 14 days of a yearly renewal', 'cancel in Settings &gt; Manage billing', 'Once any of its messages have been sent, it can&#x27;t be refunded',
    `mailto:${SUPPORT_EMAIL}`, 'consumer protection law',
  ]) assert.ok(html.includes(phrase), `refund policy must say: ${phrase}`);
  assert.match(await read('src/components/marketing/legal/RefundPolicy.tsx'), /DRAFT FOR OWNER \/ LEGAL REVIEW/);

  const page = await read('src/app/(marketing)/refunds/page.tsx');
  assert.match(page, /if \(BETA_MODE\) notFound\(\);/);
  assert.match(page, /createMetadata\(/);
  assert.match(page, /path: "\/refunds"/);

  const paths = sitemap().map(entry => new URL(entry.url).pathname);
  assert.equal(paths.includes('/refunds'), !BETA_MODE);
  assert.match(await read('src/components/layout/Footer.tsx'), /\.\.\.\(BETA_MODE \? \[\] : \[\{ label: "Refund Policy", href: "\/refunds" \}\]\)/);
});

test('privacy and support explain billing once paid plans are on', async () => {
  const privacy = await read('src/app/(marketing)/privacy/page.tsx');
  assert.match(privacy, /Last updated: December 12, 2026/);
  assert.match(privacy, /go straight to Stripe and we never see or store your full card number/);
  assert.match(privacy, /customer ID/);
  assert.match(privacy, /generally six years in Canada/);
  assert.match(privacy, /Payments are turned off for now/, 'the beta wording stays for the beta');

  const support = await read('src/app/(marketing)/support/page.tsx');
  assert.match(support, /\{BETA_MODE \? \(/);
  assert.match(support, /Settings &gt; Manage billing/);
  assert.match(support, /href="\/refunds"/);
  assert.match(support, /SealSend is a free beta/);
});
