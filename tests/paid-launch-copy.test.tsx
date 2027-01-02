import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import sitemap from '../src/app/sitemap';
import { homeFaqs } from '../src/components/marketing/home-faqs';
import { PaidTerms } from '../src/components/marketing/legal/PaidTerms';
import { RefundPolicy } from '../src/components/marketing/legal/RefundPolicy';
import { pricingFaqs } from '../src/components/pricing/PricingFAQ';
import { BETA_MODE, EVENT_PASS, EVENT_PASS_TEXTS_FEATURE, PRO_ANNUAL, PUBLIC_PRICING_PLANS } from '../src/lib/constants';
import { SUPPORT_EMAIL } from '../src/lib/legal';
import { BETA_DEFAULT_DESCRIPTION, DEFAULT_DESCRIPTION, PAID_DEFAULT_DESCRIPTION, defaultDescription } from '../src/lib/metadata';
import { getTeamMemberLimit } from '../src/lib/entitlements';
import { NEEDS_PASS_NOTE, PAID_CAPACITY_ANSWER } from '../src/lib/pricing-copy';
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

  assert.deepEqual(homeFaqs(true, true).map(faq => faq.question), [
    'Do my guests need to download anything?', 'How do I send the invitation?', 'What about my second event?',
    'Can I export or delete my data?', 'What happens after the beta?',
  ]);
  assert.doesNotMatch(text(homeFaqs(false, true)), /beta/i);
  assert.match(text(homeFaqs(false, true)), /archive/i);

  assert.equal(capacityAnswer(true), BETA_CAPACITY_ANSWER);
  assert.equal(capacityAnswer(false), PAID_CAPACITY_ANSWER);
  assert.doesNotMatch(PAID_CAPACITY_ANSWER, /beta/i);
  for (const useCase of Object.values(USE_CASES)) {
    for (const faq of useCase.faqs) assert.ok(faq.answer !== (BETA_MODE ? PAID_CAPACITY_ANSWER : BETA_CAPACITY_ANSWER), useCase.slug);
  }
});

test('paid copy takes its prices from the billing constants', () => {
  assert.match(PAID_CAPACITY_ANSWER, new RegExp(`\\$${EVENT_PASS.priceCents / 100} USD`));
  assert.ok(PAID_CAPACITY_ANSWER.includes(`$${PRO_ANNUAL.price.toFixed(2)} USD a year`));
  const faqs = text(pricingFaqs(false, true));
  assert.ok(faqs.includes(`$${PRO_ANNUAL.price.toFixed(2)}`));
  assert.ok(faqs.includes('$5'));
  const pro = PUBLIC_PRICING_PLANS.find(plan => plan.id === 'pro_annual')!;
  assert.equal(pro.price, PRO_ANNUAL.price, 'PUBLIC_PRICING_PLANS and PRO_ANNUAL disagree on the Pro price');
});

test('plan copy matches what each plan allows', async () => {
  // Seats include the owner, so co-hosts are one fewer.
  const pass = PUBLIC_PRICING_PLANS.find(plan => plan.id === 'event_pass')!;
  assert.ok(pass.features.some(feature => feature.includes(`up to ${getTeamMemberLimit('free', 'event_pass') - 1} co-hosts`)));

  // Free events have no helpers or sign-up list once paid plans are on, so those lines must say so.
  assert.equal(getTeamMemberLimit('free', 'free'), 1);
  assert.equal(NEEDS_PASS_NOTE, BETA_MODE ? '' : ' Needs an Event Pass or SealSend Pro.');
  const clubs = USE_CASES['clubs-associations'];
  for (const line of [clubs.benefits[1].description, clubs.benefits[2].description, clubs.faqs[2].answer, USE_CASES.weddings.benefits[3].description]) {
    assert.ok(line.endsWith(BETA_MODE ? '.' : NEEDS_PASS_NOTE), line);
  }
  assert.match(await read('src/app/(marketing)/how-it-works/page.tsx'), /check-in access to the event\.\$\{NEEDS_PASS_NOTE\}/);

  // Signed-in lines that name the beta must follow the switch.
  assert.match(await read('src/components/dashboard/BetaFeedback.tsx'), /BETA_MODE \? "Help shape the SealSend beta" : "Help shape SealSend"/);
  assert.match(await read('src/components/dashboard/CloneEventButton.tsx'), /The free \$\{BETA_MODE \? 'beta' : 'plan'\}/);
});

test('paid pricing FAQ answers refunds, renewal, currency and SMS credits', () => {
  const faqs = text(pricingFaqs(false, true));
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
  const html = renderToStaticMarkup(<PaidTerms textsAvailable />);
  for (const phrase of [
    'Last updated: December 12, 2026', 'US dollars (USD)', 'paid once for one event', 'renews automatically',
    'reminder before each renewal', 'Settings &gt; Manage billing', 'until the end of the year you already paid for',
    'processed by Stripe', 'Taxes may apply', 'at least 30 days before a new price', 'href="/refunds"', 'Chargebacks',
    'fees you paid us in the 12 months before', 'USD $100', SUPPORT_EMAIL, 'Ontario',
  ]) assert.ok(html.includes(phrase), `paid terms must say: ${phrase}`);
  assert.doesNotMatch(html, /free beta|beta plan/i);
  assert.doesNotMatch(html, taxAtCheckout);
  assert.match(await read('src/components/marketing/legal/PaidTerms.tsx'), /DRAFT FOR OWNER \/ LEGAL REVIEW/);

  const page = await read('src/app/(marketing)/terms/page.tsx');
  assert.match(page, /if \(!BETA_MODE\) return <PaidTerms textsAvailable=\{isTwilioConfigured\(\)\} \/>;/);
  assert.match(page, /Last updated: October 6, 2026/);
});

test('texts are not sold or promised until SealSend can send them', async () => {
  const texts = /\bSMS\b|text message/i;
  assert.doesNotMatch(text(homeFaqs(false, false)), texts);
  assert.doesNotMatch(text(pricingFaqs(false, false)), texts);
  assert.doesNotMatch(renderToStaticMarkup(<PaidTerms textsAvailable={false} />), texts);
  assert.doesNotMatch(renderToStaticMarkup(<RefundPolicy textsAvailable={false} />), texts);
  assert.doesNotMatch(JSON.stringify(PUBLIC_PRICING_PLANS), texts);
  assert.doesNotMatch(PAID_CAPACITY_ANSWER, texts);

  // Once Twilio is connected they come back by themselves.
  assert.match(text(homeFaqs(false, true)), texts);
  assert.match(text(pricingFaqs(false, true)), texts);
  assert.match(renderToStaticMarkup(<PaidTerms textsAvailable />), /500 SMS segments for that event/);
  assert.match(renderToStaticMarkup(<RefundPolicy textsAvailable />), /SMS top-ups/);
  assert.match(EVENT_PASS_TEXTS_FEATURE, /^500 SMS segments/);

  const topUp = await read('src/app/api/checkout/sms-top-up/route.ts');
  assert.ok(topUp.indexOf('!isTwilioConfigured()') < topUp.indexOf('createSmsTopUpCheckoutSession({'), 'top-ups must be refused before checkout');
  assert.match(await read('src/app/(dashboard)/events/[eventId]/page.tsx'), /smsBalance = isTwilioConfigured\(\) && isSmsMetered\(/);
  assert.doesNotMatch(await read('src/components/features/UpgradeActions.tsx'), /SMS/);
});

test('refund policy covers each purchase and how to ask', async () => {
  const html = renderToStaticMarkup(<RefundPolicy textsAvailable />);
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
  assert.match(privacy, /Last updated: December 23, 2026/);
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

test('the beta copy says SealSend emails guests, and that texts are off', async () => {
  const support = await read('src/app/(marketing)/support/page.tsx');
  for (const copy of [text(homeFaqs(true, false)), text(pricingFaqs(true, false)), support]) {
    assert.doesNotMatch(copy, /doesn't send text messages or emails|Emails and text messages to guests/);
  }
  assert.match(text(homeFaqs(true, false)), /SealSend emails each of them an invitation.*doesn't send text messages yet/);
  assert.match(text(pricingFaqs(true, false)), /SealSend can email your guests.*doesn't send text messages yet/);
  assert.match(support, /Invite guests by email or share your event link\. Text messages to guests, and payments, are turned off for now\./);
});
