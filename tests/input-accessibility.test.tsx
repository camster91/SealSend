import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { Input } from '../src/components/ui/Input';
import { Select } from '../src/components/ui/Select';
import { Textarea } from '../src/components/ui/Textarea';

test('unidentified labeled inputs receive distinct associated IDs', () => {
  const markup = renderToStaticMarkup(<><Input label="Invite by email" /><Input label="Workspace name" /></>);
  const labels = [...markup.matchAll(/<label[^>]*for="([^"]+)"/g)].map(match => match[1]);
  const inputs = [...markup.matchAll(/<input[^>]*id="([^"]+)"/g)].map(match => match[1]);
  assert.equal(labels.length, 2);
  assert.equal(new Set(labels).size, 2);
  assert.deepEqual(labels, inputs);
});

test('explicit input IDs and existing descriptions survive error association', () => {
  const markup = renderToStaticMarkup(<Input id="invite-email" label="Email" error="Enter a valid email" aria-describedby="invite-help" />);
  assert.match(markup, /for="invite-email"/);
  assert.match(markup, /aria-invalid="true"/);
  assert.match(markup, /aria-describedby="invite-help invite-email-error"/);
  assert.match(markup, /<p id="invite-email-error"/);
});

test('select and textarea errors are tied to their field', () => {
  const select = renderToStaticMarkup(<Select id="rsvp-meal" label="Meal" options={[{ value: 'Fish', label: 'Fish' }]} error="Pick a meal" />);
  assert.match(select, /<select[^>]*aria-invalid="true"[^>]*aria-describedby="rsvp-meal-error"/);
  assert.match(select, /<p id="rsvp-meal-error"/);
  const textarea = renderToStaticMarkup(<Textarea id="rsvp-note" label="Note" error="Add a note" />);
  assert.match(textarea, /<textarea[^>]*aria-invalid="true"[^>]*aria-describedby="rsvp-note-error"/);
  assert.match(textarea, /<p id="rsvp-note-error"/);
  assert.doesNotMatch(renderToStaticMarkup(<Textarea id="plain" />), /aria-invalid|aria-describedby/);
});
