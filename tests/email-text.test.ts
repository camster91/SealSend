import test from "node:test";
import assert from "node:assert/strict";

import { htmlToText } from "../src/lib/email";
import { buildInvitationEmail } from "../src/lib/email-templates";

test("plain-text part keeps links as label (url)", () => {
  const text = htmlToText('<html><head><title>x</title><style>p{}</style></head><body><p>Hi &amp; welcome</p><a href="https://sealsend.app/e/party?t=1&amp;x=2" style="a">  <strong>RSVP</strong> now </a><br><a href="https://sealsend.app">https://sealsend.app</a></body></html>');
  assert.equal(text, "Hi & welcome\nRSVP now (https://sealsend.app/e/party?t=1&x=2)\nhttps://sealsend.app");
});

test("plain-text part decodes common entities", () => {
  assert.equal(htmlToText("<p>A &middot; B &#39;C&#x27; &lt;D&gt;</p>"), "A · B 'C' <D>");
});

test("plain-text part drops markup and blank runs", () => {
  assert.equal(htmlToText("<table><tr><td>  One  </td></tr>\n\n\n\n<tr><td>Two</td></tr></table>"), "One\n\nTwo");
});

test("a real invitation keeps its RSVP link in the text part", () => {
  const { html } = buildInvitationEmail({
    guestName: "Sam", eventTitle: "Garden party", eventDate: "2026-12-12T20:30:00.000Z", eventTimezone: "America/Toronto",
    locationName: null, rsvpUrl: "https://sealsend.app/e/garden?t=abc",
    compliance: { hostName: "Priya", unsubscribeUrl: "https://sealsend.app/unsubscribe/abc.def" },
  });
  const text = htmlToText(html);
  assert.match(text, /\(https:\/\/sealsend\.app\/e\/garden\?t=abc\)/);
  assert.doesNotMatch(text, /<[a-z]/i);
});
