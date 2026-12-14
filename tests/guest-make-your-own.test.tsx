import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { GUEST_SIGNUP_HREF, MakeYourOwnInvite } from '../src/components/public-event/MakeYourOwnInvite';
import { normalizeMarketingChannel } from '../src/lib/analytics/marketing-attribution';

test('guests who replied get one small link to make their own invite', () => {
  assert.equal(GUEST_SIGNUP_HREF, '/signup?source=referral');
  assert.equal(normalizeMarketingChannel(new URL(GUEST_SIGNUP_HREF, 'https://sealsend.app').searchParams.get('source')), 'referral');
  const markup = renderToStaticMarkup(<MakeYourOwnInvite />);
  assert.match(markup, /href="\/signup\?source=referral"/);
  assert.match(markup, /Make your own invite with SealSend/);
  assert.equal(markup.split('<a ').length - 1, 1);
});

test('the link shows only after the reply, and only where the badge would', () => {
  const form = readFileSync('src/components/public-event/RSVPForm.tsx', 'utf8');
  const thanks = form.indexOf('if (submitted) {');
  const closed = form.indexOf('RSVPs are closed');
  const link = form.indexOf('{showMakeYourOwn && <MakeYourOwnInvite />}');
  assert.ok(thanks > 0 && link > thanks && link < closed, 'link sits in the thank-you card');
  assert.match(form, /showMakeYourOwn = false/);

  const page = readFileSync('src/app/e/[slug]/page.tsx', 'utf8');
  assert.match(page, /showMakeYourOwn=\{showBadge\}/);
  assert.match(page, /const showBadge = !branding\?\.whiteLabel/);
});
