/**
 * Email client.
 *
 * Two providers, tried in this order:
 * 1. Mailgun, when MAILGUN_API_KEY and MAILGUN_DOMAIN are set.
 * 2. Cloudflare Email Service, through the Worker's `EMAIL` send_email binding,
 *    when that binding exists and FROM_EMAIL is set to an address on a domain
 *    that is onboarded to Email Sending (see docs/cloudflare-migration.md).
 *
 * With neither configured, email is off: isEmailConfigured() is false and
 * sendEmail() throws, so callers that need email can say so up front.
 */

import { sendEmail as sendMailgunEmail, isMailgunConfigured } from './mailgun';
import { assertApprovedRecipient } from './communications-safety';
import { getBinding } from '@/lib/runtime-bindings';
import { isUndeliverableEmail } from '@/lib/review-user';

export { isMailgunConfigured };

type CloudflareEmailBinding = {
  send(message: {
    to: string | string[];
    from: string | { email: string; name?: string };
    subject: string;
    html?: string;
    text?: string;
    replyTo?: string;
    headers?: Record<string, string>;
  }): Promise<{ messageId?: string } | undefined>;
};

function cloudflareEmailBinding(): CloudflareEmailBinding | undefined {
  const binding = getBinding<CloudflareEmailBinding>('EMAIL');
  return binding && typeof binding.send === 'function' ? binding : undefined;
}

export function isCloudflareEmailConfigured(): boolean {
  return !!cloudflareEmailBinding() && !!process.env.FROM_EMAIL;
}

export function isEmailConfigured(): boolean {
  return isMailgunConfigured() || isCloudflareEmailConfigured();
}

/**
 * Email + password sign-up is only open while no email provider is configured,
 * because then a host can't receive a sign-in code.
 */
export function isPasswordSignupEnabled(): boolean {
  return !isEmailConfigured();
}

interface SendEmailParams {
  from?: string;
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  /** Extra MIME headers, e.g. List-Unsubscribe. */
  headers?: Record<string, string>;
}

/** "SealSend <hello@sealsend.app>" -> { name, email }; a bare address stays a string. */
function parseFrom(from: string): string | { email: string; name?: string } {
  const match = from.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (!match) return from.trim();
  const name = match[1].replace(/^"|"$/g, '').trim();
  return name ? { email: match[2].trim(), name } : match[2].trim();
}

const decodeEntities = (value: string) => value
  .replace(/&nbsp;/g, ' ')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&quot;/g, '"')
  .replace(/&middot;/g, '·')
  .replace(/&mdash;/g, '—')
  .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
  .replace(/&#x([0-9a-f]+);/gi, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
  .replace(/&amp;/g, '&');

/** Plain-text part for an HTML email. Links stay usable as "label (url)". */
export function htmlToText(html: string): string {
  return decodeEntities(html
    .replace(/<(style|head|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<a\b[^>]*?href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, (_, href: string, inner: string) => {
      const label = inner.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();
      const url = href.replace(/&amp;/g, '&');
      return !label || label === url ? url : `${label} (${url})`;
    })
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|h[1-6]|li|tr|td|table)>/gi, '\n')
    .replace(/<[^>]+>/g, ''))
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export async function sendEmail(params: SendEmailParams): Promise<{ id: string }> {
  const recipients = Array.isArray(params.to) ? params.to : [params.to];
  // The reviewers' made-up guests: count it as sent, so sending can be tried without bouncing real mail.
  if (recipients.every(isUndeliverableEmail)) return { id: `sample-${crypto.randomUUID()}` };
  for (const recipient of recipients) {
    assertApprovedRecipient(recipient);
  }

  const fromEmail = params.from || process.env.FROM_EMAIL;
  const text = params.text ?? htmlToText(params.html);

  if (isMailgunConfigured()) {
    if (!fromEmail) throw new Error('FROM_EMAIL not configured');
    const result = await sendMailgunEmail({
      from: fromEmail,
      to: params.to,
      subject: params.subject,
      html: params.html,
      text,
      replyTo: params.replyTo,
      headers: params.headers,
    });
    return { id: result.id };
  }

  const binding = cloudflareEmailBinding();
  if (binding && fromEmail) {
    const result = await binding.send({
      from: parseFrom(fromEmail),
      to: params.to,
      subject: params.subject,
      html: params.html,
      text,
      ...(params.replyTo ? { replyTo: params.replyTo } : {}),
      ...(params.headers ? { headers: params.headers } : {}),
    });
    return { id: result?.messageId ?? crypto.randomUUID() };
  }

  throw new Error(
    'Email is not configured. Set MAILGUN_API_KEY and MAILGUN_DOMAIN, or set FROM_EMAIL with the Cloudflare EMAIL binding.'
  );
}
