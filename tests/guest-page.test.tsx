import { needsSignIn } from '../src/lib/marketing-routes';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { EventDetails } from '../src/components/public-event/EventDetails';
import { RSVPForm } from '../src/components/public-event/RSVPForm';
import { eventHasEnded, keptPlusOneIndexes, rsvpSubmission, showsField, withAttendanceQuestion } from '../src/lib/rsvp-form';
import { countdownText } from '../src/components/public-event/EventDetails';
import type { Event, RSVPField } from '../src/types/database';

const event = {
  id: 'e1', slug: 'garden', title: 'Garden party', event_date: '2026-12-12T20:30:00.000Z', event_timezone: 'America/Toronto', event_end_date: null,
  location_name: 'Rosewood Hall', location_address: '123 Example Street', host_name: 'Priya', description: null, dress_code: null, rsvp_deadline: null,
  invitation_headline: "You're invited: Garden party",
  invitation_body: 'Priya would love for you to join us on Saturday, December 12 at 3:30 PM at Rosewood Hall. Please let us know if you can make it.',
  registry_links: [], customization: {}, updated_at: '2026-01-01T00:00:00.000Z',
} as unknown as Event;
const field = (field_name: string, field_type: string, extra = {}) =>
  ({ id: field_name, field_name, field_type, field_label: field_name, is_required: false, is_enabled: true, sort_order: 1, options: null, placeholder: null, ...extra }) as unknown as RSVPField;

test('details show the weekday, host and directions once each', () => {
  const markup = renderToStaticMarkup(<EventDetails event={event} showTitle={false} />);
  assert.match(markup, /Saturday, December 12/);
  assert.match(markup, /3:30\s?PM/);
  assert.equal(markup.split('Rosewood Hall').length - 1, 1);
  assert.equal(markup.split('123 Example Street').length - 1, 1);
  assert.match(markup, /Hosted by Priya/);
  assert.match(markup, /Get directions/i);
  assert.doesNotMatch(markup, /<h1/);
});

test('generated wording that repeats the details is not shown, host wording is', () => {
  assert.doesNotMatch(renderToStaticMarkup(<EventDetails event={event} />), /would love for you|You&#x27;re invited/);
  const own = { ...event, invitation_headline: 'Come celebrate', invitation_body: 'Bring a hat!' } as Event;
  const markup = renderToStaticMarkup(<EventDetails event={own} />);
  assert.match(markup, /Come celebrate/);
  assert.match(markup, /Bring a hat!/);
  assert.match(markup, /<h1[^>]*>Garden party/);
});

test('every reply asks whether the guest is coming, first', () => {
  const asked = withAttendanceQuestion([field('email', 'email')]);
  assert.equal(asked[0].field_type, 'attendance');
  assert.equal(asked[0].is_required, true);
  const own = field('attendance', 'attendance', { sort_order: 9 });
  assert.deepEqual(withAttendanceQuestion([field('email', 'email'), own]).map(f => f.field_name), ['attendance', 'email']);
  const off = field('attendance', 'attendance', { is_enabled: false });
  assert.equal(withAttendanceQuestion([off]).filter(f => f.is_enabled && f.field_type === 'attendance').length, 1);
  const markup = renderToStaticMarkup(<RSVPForm eventSlug="garden" fields={[field('email', 'email')]} primaryColor="#1b2a4a" />);
  assert.ok(markup.indexOf('Not Attending') < markup.indexOf('Your Name *'));
});

test('a guest who declines is not asked for, or saved with, extra guests', () => {
  const headcount = field('headcount', 'number');
  assert.equal(showsField(headcount, 'not_attending'), false);
  assert.equal(showsField(headcount, 'attending'), true);
  assert.equal(showsField(field('dietary', 'text'), 'not_attending'), false);
  assert.equal(showsField(field('dietary', 'text', { is_required: true }), 'not_attending'), true);
  assert.deepEqual(rsvpSubmission('not_attending', 3, [{ name: 'Sam' }]), { headcount: 1, plus_ones: [] });
  assert.deepEqual(rsvpSubmission('attending', 2, [{ name: ' ' }, { name: 'Sam' }]), { headcount: 2, plus_ones: [{ name: 'Sam' }] });
});

test('unnamed plus-ones with answers are kept as "Guest N" and errors point at their card', () => {
  const cards = [{ name: '' }, { name: '', answers: { meal: 'Fish' } }, { name: 'Sam', answers: { meal: '' } }, { name: '', answers: { meal: [] } }];
  assert.deepEqual(keptPlusOneIndexes(cards), [1, 2]);
  assert.deepEqual(rsvpSubmission('attending', 5, cards).plus_ones, [
    { name: 'Guest 2', answers: { meal: 'Fish' } },
    { name: 'Sam', answers: { meal: '' } },
  ]);
  const form = readFileSync('src/components/public-event/RSVPForm.tsx', 'utf8');
  assert.match(form, /cardIndexes\[Number\(i\)\]/);
});

test('the reply comes before messages, and guests can find privacy and help', () => {
  const page = readFileSync('src/app/e/[slug]/page.tsx', 'utf8');
  assert.ok(page.indexOf('<EventDetails') < page.indexOf('<RSVPForm'));
  for (const later of ['<SignupBoard', '<GuestSocial', '<CommentsSection']) assert.ok(page.indexOf('<RSVPForm') < page.indexOf(later), later);
  assert.match(page, /href="\/privacy"/);
  assert.match(page, /href="\/support"/);
  assert.doesNotMatch(page, /ConfettiEffect|Seal and Send/);
  assert.match(page, /unknownLink/);
});

test('a broken invitation link lands on a guest page with no sign-in form', () => {
  const page = readFileSync('src/app/invite/problem/page.tsx', 'utf8');
  assert.match(page, /ask (your|the) host/i);
  assert.doesNotMatch(page, /password|LoginForm/i);
  for (const file of ['src/app/invite/accept/route.ts', 'src/app/guest/update/[token]/route.ts']) {
    assert.match(readFileSync(file, 'utf8'), /\/invite\/problem/);
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\/login\?error/);
  }
  assert.equal(needsSignIn('/invite/problem'), false);
});

test('the default border colour never overrides a chosen one', () => {
  const css = readFileSync('src/app/globals.css', 'utf8');
  assert.match(css, /@layer base \{\s*\* \{\s*@apply border-border;\s*\}\s*\}/);
});

test('an event has ended after its end, or after its start when no end is set', () => {
  const now = new Date('2026-12-12T22:00:00.000Z');
  assert.equal(eventHasEnded({ event_date: '2026-12-12T20:30:00.000Z', event_end_date: '2026-12-12T23:00:00.000Z' }, now), false);
  assert.equal(eventHasEnded({ event_date: '2026-12-12T20:30:00.000Z', event_end_date: new Date('2026-12-12T21:00:00.000Z') as unknown as string }, now), true);
  assert.equal(eventHasEnded({ event_date: '2026-12-12T20:30:00.000Z', event_end_date: null }, now), true);
  assert.equal(eventHasEnded({ event_date: '2026-12-13T20:30:00.000Z', event_end_date: null }, now), false);
  assert.equal(eventHasEnded({ event_date: null, event_end_date: null }, now), false);
  const page = readFileSync('src/app/e/[slug]/page.tsx', 'utf8');
  assert.match(page, /eventHasEnded\(event\) \?/);
  assert.match(page, /This event has ended/);
});

test('the countdown says "1 day" and "1 hour", not "1 days"', () => {
  assert.equal(countdownText(1, 1), '1 day and 1 hour until event');
  assert.equal(countdownText(2, 0), '2 days and 0 hours until event');
  assert.equal(countdownText(0, 5), '5 hours until event');
});

test('an unpublished or removed event link says so, with only a home link', () => {
  const notFoundPage = readFileSync('src/app/e/[slug]/not-found.tsx', 'utf8');
  assert.match(notFoundPage, /This event isn&apos;t available/);
  assert.match(notFoundPage, /It may have been unpublished or removed\. Check with your host\./);
  assert.match(notFoundPage, /href="\/"/);
  assert.doesNotMatch(notFoundPage, /dashboard/i);
  const page = readFileSync('src/app/e/[slug]/page.tsx', 'utf8');
  assert.match(page, /WHERE slug = \$1 AND status = \$2',\s*\[slug, 'published'\]\s*\);\s*if \(!event\) notFound\(\);/);
});

test('custom question errors show by their field', () => {
  const form = readFileSync('src/components/public-event/RSVPForm.tsx', 'utf8');
  assert.equal((form.match(/error=\{customFieldErrors\[field\.field_name\]\}/g) ?? []).length, 6);
  assert.equal((form.match(/error=\{fieldError\}/g) ?? []).length, 2);
});

test('a full event says so up front and only blocks Attending', () => {
  const markup = renderToStaticMarkup(<RSVPForm eventSlug="garden" fields={[]} primaryColor="#1b2a4a" spotsRemaining={0} />);
  assert.match(markup, /This event is full/);
  assert.match(markup, /<button[^>]*disabled=""[^>]*>Attending<\/button>/);
  assert.doesNotMatch(markup, /<button[^>]*disabled=""[^>]*>(Not Attending|Maybe)<\/button>/);
  const open = renderToStaticMarkup(<RSVPForm eventSlug="garden" fields={[]} primaryColor="#1b2a4a" spotsRemaining={3} />);
  assert.doesNotMatch(open, /This event is full/);
});

test('guest copy: same reply words everywhere, SealSend name, STOP line, invite-link note', async () => {
  const subEvents = readFileSync('src/components/public-event/SubEventsSection.tsx', 'utf8');
  assert.match(subEvents, /"attending", label: "Attending" \},\s*\{ value: "not_attending", label: "Not Attending" \},\s*\{ value: "maybe", label: "Maybe" \}/);
  const { buildInviteSms, buildReminderSms } = await import('../src/lib/sms-templates');
  const invite = buildInviteSms({ guestName: 'Ana', eventTitle: 'Gala', eventDate: null, locationName: null, rsvpUrl: 'https://x' });
  assert.match(invite, /Reply STOP to opt out\./);
  assert.match(invite, /- Sent via SealSend$/);
  assert.match(buildReminderSms({ guestName: 'Ana', eventTitle: 'Gala', eventDate: null, rsvpUrl: 'https://x' }), /- Sent via SealSend$/);
  assert.match(readFileSync('src/app/api/auth/send-code/route.ts', 'utf8'), /Your SealSend \$\{role/);
  const form = readFileSync('src/components/public-event/RSVPForm.tsx', 'utf8');
  assert.match(form, /inviteToken\s*\?\s*"You can change your reply any time from your invite link\."/);
});

test('event share image never uses a video or PDF and falls back to the site card', async () => {
  const { eventOgImages, OG_IMAGE } = await import('../src/lib/metadata');
  assert.deepEqual(eventOgImages('https://cdn.example.com/card.jpg', 'image'), ['https://cdn.example.com/card.jpg']);
  assert.deepEqual(eventOgImages('https://cdn.example.com/clip.mp4', 'upload'), [OG_IMAGE]);
  assert.deepEqual(eventOgImages('https://cdn.example.com/clip.webm?v=2', 'url'), [OG_IMAGE]);
  assert.deepEqual(eventOgImages('https://cdn.example.com/x', 'video'), [OG_IMAGE]);
  assert.deepEqual(eventOgImages('https://cdn.example.com/card.pdf', 'pdf'), [OG_IMAGE]);
  assert.deepEqual(eventOgImages(null, 'upload'), [OG_IMAGE]);
  assert.match(readFileSync('src/app/e/[slug]/page.tsx', 'utf8'), /images: eventOgImages\(event\.design_url, event\.design_type\)/);
});
