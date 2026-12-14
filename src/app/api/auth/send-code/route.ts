import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { query, queryOne } from '@/lib/db/client';
import { rateLimit, getClientIp } from '@/lib/rate-limit';
import { isEmailConfigured, sendEmail } from '@/lib/email';
import { validateAndFormatPhone } from '@/lib/phone-validation';
import { getTwilioClient, getTwilioSendOptions, isTwilioConfigured } from '@/lib/twilio';
import { sendCodeSchema } from '@/lib/validations';
import { assertApprovedRecipient, isApprovedRecipient } from '@/lib/communications-safety';
import { hashAuthCode } from '@/lib/auth/code-hash';
import { isSmsCountryAllowed, SMS_SIGN_IN_COUNTRY_MESSAGE } from '@/lib/sms-country';

// Sign-in text codes: at most 3 per IP per 10 minutes and 60 an hour across everyone.
// (Not exported: a route file may only export its handlers.)
const SMS_CODES_PER_IP = 3;
const SMS_CODES_GLOBAL_PER_HOUR = 60;

export async function POST(request: NextRequest) {
  try {
    const ip = getClientIp(request);
    const { success: rateLimitOk } = await rateLimit(`send-code:${ip}`, { max: 5, windowSeconds: 600 });
    if (!rateLimitOk) {
      return NextResponse.json(
        { error: 'Too many requests. Please wait a few minutes before trying again.' },
        { status: 429 }
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'Missing required fields' },
        { status: 400 }
      );
    }

    const parsed = sendCodeSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const { method, email, phone, eventId } = parsed.data;

    // Text codes cost money and are the target of SMS pumping, so they get a tighter
    // per-IP limit on top of the one above: 3 per 10 minutes instead of 5.
    if (method === 'phone') {
      const { success: smsIpLimitOk } = await rateLimit(`send-code-sms:${ip}`, { max: SMS_CODES_PER_IP, windowSeconds: 600 });
      if (!smsIpLimitOk) {
        return NextResponse.json(
          { error: 'Too many requests. Please wait a few minutes before trying again.' },
          { status: 429 }
        );
      }
    }

    // SMS is off whenever Twilio isn't configured; say so instead of failing at send time.
    if (method === 'phone' && !isTwilioConfigured()) {
      return NextResponse.json(
        { error: 'Text message sign-in is turned off right now. Please use your email.' },
        { status: 400 }
      );
    }

    if (method === 'email' && !isEmailConfigured()) {
      return NextResponse.json(
        { error: eventId ? 'Email codes are turned off right now. Use the link in your invitation.' : 'Email codes are turned off right now. Please sign in with your password.' },
        { status: 400 }
      );
    }

    // Validate and format phone number if using SMS
    let formattedPhone: string | null = null;
    if (method === 'phone' && phone) {
      const phoneValidation = validateAndFormatPhone(phone);
      if (!phoneValidation.valid) {
        return NextResponse.json(
          { error: phoneValidation.error || 'Invalid phone number' },
          { status: 400 }
        );
      }
      formattedPhone = phoneValidation.formatted ?? null;
      if (!formattedPhone || !isSmsCountryAllowed(formattedPhone)) {
        return NextResponse.json({ error: SMS_SIGN_IN_COUNTRY_MESSAGE }, { status: 400 });
      }
    }

    const recipientKey = method === 'email' ? email!.toLowerCase() : formattedPhone!;
    const { success: recipientLimitOk } = await rateLimit(`send-code-recipient:${recipientKey}`, {
      max: 5,
      windowSeconds: 600,
    });
    if (!recipientLimitOk) {
      return NextResponse.json(
        { error: 'Too many codes requested for this address. Please wait a few minutes.' },
        { status: 429 }
      );
    }

    // Longer caps so the form can't be used to flood one inbox or run up sending
    // costs from many IP addresses: 10 codes a day per address, and an hourly cap
    // overall (200 emails, 60 texts).
    const { success: recipientDailyOk } = await rateLimit(`send-code-recipient-day:${recipientKey}`, {
      max: 10,
      windowSeconds: 86_400,
    });
    if (!recipientDailyOk) {
      return NextResponse.json(
        { error: 'Too many codes requested for this address today. Please try again tomorrow.' },
        { status: 429 }
      );
    }
    const { success: globalLimitOk } = await rateLimit(`send-code-global:${method}`, {
      max: method === 'phone' ? SMS_CODES_GLOBAL_PER_HOUR : 200,
      windowSeconds: 3_600,
    });
    if (!globalLimitOk) {
      if (method === 'phone') {
        console.warn(`[sms-cap] Sign-in text codes hit the global cap of ${SMS_CODES_GLOBAL_PER_HOUR} an hour; refusing until it clears.`);
      }
      return NextResponse.json(
        { error: 'We are sending a lot of codes right now. Please try again in a few minutes.' },
        { status: 429 }
      );
    }

    // While COMMUNICATIONS_TEST_ONLY is on, only allow-listed recipients can get a code.
    // Check before creating one, so the visitor gets a clear answer rather than a send failure.
    if (!isApprovedRecipient(recipientKey)) {
      return NextResponse.json(
        { error: "SealSend is invite-only right now, so we can't send a code to this address yet." },
        { status: 403 }
      );
    }

    // Host login/signup (no eventId) → admin role.
    // Guest access (with eventId) → must be on the event guest list.
    let role: 'admin' | 'guest' = 'admin';

    if (eventId) {
      role = 'guest';
      const guest = await queryOne<{ id: string }>(
        method === 'email'
          ? 'SELECT id FROM guests WHERE event_id = $1 AND LOWER(email) = LOWER($2)'
          : 'SELECT id FROM guests WHERE event_id = $1 AND phone = $2',
        [eventId, method === 'email' ? email : formattedPhone]
      );

      if (!guest) {
        // Generic error to avoid guest-list enumeration
        return NextResponse.json(
          { error: 'Unable to send code. Check your details and try again.' },
          { status: 400 }
        );
      }
    }

    // Generate 6-digit code using cryptographically secure randomness
    const code = crypto.randomInt(100000, 1000000).toString();

    // Invalidate only this login context, not another active host/guest flow.
    if (method === 'email' && email) {
      await query('DELETE FROM auth_codes WHERE email = $1 AND role = $2 AND event_id IS NOT DISTINCT FROM $3', [email.toLowerCase(), role, eventId ?? null]);
    } else if (method === 'phone' && formattedPhone) {
      await query('DELETE FROM auth_codes WHERE phone = $1 AND role = $2 AND event_id IS NOT DISTINCT FROM $3', [formattedPhone, role, eventId ?? null]);
    }

    // Store code in database
    try {
      await query(
        `INSERT INTO auth_codes (email, phone, code_hash, role, event_id, expires_at)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [
          email ? email.toLowerCase() : null,
          formattedPhone || null,
          hashAuthCode({ code, recipient: recipientKey, role, eventId }),
          role,
          eventId || null,
          new Date(Date.now() + 15 * 60 * 1000).toISOString()
        ]
      );
    } catch (dbError) {
      console.error('Database error:', dbError);
      return NextResponse.json(
        { error: 'Failed to generate code' },
        { status: 500 }
      );
    }

    // Send code via appropriate channel
    if (method === 'email' && email) {
      try {
        await sendEmail({
          to: email,
          subject: role === 'admin' ? 'Your SealSend Login Code' : 'Your Guest Access Code',
          html: generateEmailTemplate(code, role, eventId),
        });
      } catch (error) {
        console.error('Email error:', error);
        return NextResponse.json(
          { error: 'Failed to send verification email. Please try again.' },
          { status: 500 }
        );
      }
    } else if (method === 'phone' && formattedPhone) {
      try {
        assertApprovedRecipient(formattedPhone);
        const twilioClient = getTwilioClient();
        await twilioClient.messages.create({
          body: `Your SealSend ${role === 'admin' ? 'login' : 'guest'} access code: ${code}. This code expires in 15 minutes.`,
          to: formattedPhone,
          ...getTwilioSendOptions(),
        });
      } catch (error) {
        console.error('SMS error:', error);
        return NextResponse.json(
          { error: 'Failed to send verification SMS. Please try again.' },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({
      success: true,
      message: `Code sent to your ${method === 'email' ? 'email' : 'phone'}`,
    });
  } catch (error) {
    console.error('Auth error:', error);
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}

function generateEmailTemplate(code: string, role: 'admin' | 'guest', eventId?: string): string {
  const isAdmin = role === 'admin';
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || 'https://sealsend.app';
  const loginUrl = isAdmin ? `${siteUrl}/login` : eventId ? `${siteUrl}/events/${encodeURIComponent(eventId)}/guest` : `${siteUrl}/login`;

  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8" /><meta name="viewport" content="width=device-width,initial-scale=1" /></head>
<body style="margin:0;padding:0;background-color:#f3f4f6;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Helvetica Neue',Arial,sans-serif;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:40px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;">
          <tr><td bgcolor="#7c3aed" style="height:4px;background-color:#7c3aed;background:linear-gradient(to right,#7c3aed,#ec4899,#3b82f6);border-radius:16px 16px 0 0;"></td></tr>
        </table>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:0 0 16px 16px;overflow:hidden;box-shadow:0 4px 24px rgba(0,0,0,0.08);">
          <tr>
            <td bgcolor="#7c3aed" style="background-color:#7c3aed;background:linear-gradient(135deg,#7c3aed 0%,#6366f1 50%,#3b82f6 100%);padding:40px 32px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:24px;font-weight:700;">
                ${isAdmin ? 'Login Code' : 'Guest Access Code'}
              </h1>
              <p style="margin:8px 0 0;font-size:14px;color:rgba(255,255,255,0.8);">
                <span style="font-weight:600;">Seal</span><span style="color:#c4b5fd;">Send</span>
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 24px 16px;">
              <p style="margin:0;font-size:15px;color:#6b7280;line-height:1.6;">
                ${isAdmin
                  ? 'Enter the code below on the login page to access your dashboard.'
                  : 'Enter the code below to access your event as a guest.'}
              </p>
            </td>
          </tr>
          <tr>
            <td style="padding:0 24px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f8f5ff;border-radius:16px;border:2px dashed #c4b5fd;overflow:hidden;">
                <tr>
                  <td style="padding:28px 20px;text-align:center;">
                    <p style="margin:0 0 8px;font-size:11px;color:#9ca3af;text-transform:uppercase;letter-spacing:1.5px;font-weight:600;">Your verification code</p>
                    <p style="margin:0;font-size:40px;font-weight:800;letter-spacing:12px;color:#7c3aed;font-family:'Courier New',Courier,monospace;">
                      ${code}
                    </p>
                    <p style="margin:12px 0 0;font-size:13px;color:#9ca3af;">
                      Expires in 15 minutes
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:24px 24px 12px;" align="center">
              <a href="${loginUrl}" style="display:inline-block;background-color:#7c3aed;background:linear-gradient(135deg,#7c3aed,#6366f1);color:#ffffff;text-decoration:none;padding:14px 40px;border-radius:12px;font-size:16px;font-weight:600;box-shadow:0 4px 14px rgba(99,102,241,0.35);">
                ${isAdmin ? 'Go to Login' : 'Access Event'}
              </a>
            </td>
          </tr>
          <tr>
            <td style="padding:12px 24px 28px;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#fefce8;border-radius:10px;overflow:hidden;">
                <tr>
                  <td style="padding:14px 16px;">
                    <p style="margin:0;font-size:13px;color:#854d0e;line-height:1.5;">
                      <strong>Security tip:</strong> Never share this code with anyone. SealSend will never ask for your code via phone or chat.
                    </p>
                  </td>
                </tr>
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:20px 24px;border-top:1px solid #f3f4f6;text-align:center;background:#fafafa;">
              <p style="margin:0 0 4px;font-size:12px;color:#9ca3af;">
                If you didn't request this code, you can safely ignore this email.
              </p>
              <p style="margin:8px 0 0;font-size:13px;font-weight:600;">
                <span style="color:#374151;">Seal</span><span style="color:#7c3aed;">Send</span>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
