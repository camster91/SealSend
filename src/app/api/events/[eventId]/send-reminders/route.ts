import { NextRequest, NextResponse } from "next/server";
import { requireEventPermission } from '@/lib/auth/event-api-access';
import { query, queryOne } from "@/lib/db/client";
import { SQL_NOW } from "@/lib/db/sqlite-dialect";
import { rateLimit } from "@/lib/rate-limit";
import { emailQuotaMessage, reserveEmailQuota } from "@/lib/email-quota";
import { sendEmail } from "@/lib/email";
import { buildReminderEmail } from "@/lib/email-templates";
import { buildReminderSms } from "@/lib/sms-templates";
import { isTwilioConfigured, getTwilioClient, getTwilioSendOptions } from "@/lib/twilio";
import { validateAndFormatPhone } from "@/lib/phone-validation";
import { logSendSuccess, logSendFailure } from "@/lib/email-logger";
import type { Event, Guest } from "@/types/database";
import { assertApprovedRecipient } from "@/lib/communications-safety";
import { getCommunicationSuppressions, isCommunicationSuppressed } from "@/lib/communication-suppressions";
import { canUseFeature, type EventTier } from "@/lib/entitlements";
import { getUserTier } from "@/lib/subscription";
import { countSmsSegments } from "@/lib/messages/cost-estimate";
import { randomUUID } from "node:crypto";
import { decideSmsSend, getSmsBalance, isSmsMetered, releaseSmsReservation, reserveSmsSegments, smsAllowanceMessage } from "@/lib/sms-allowance";
import { guardGuestSms } from "@/lib/sms-guard";
import { emailBrand, getEventBranding, smsSignature } from "@/lib/brands";
import { contactConfirmationError, CONTACT_CONFIRMATION_MESSAGE, recordGuestContactConfirmation } from "@/lib/guest-contact-confirmation";
import { isReminderTarget } from "@/lib/reminder-targets";
import { getGuestEmailSender, guestEmailCompliance, guestEmailSendOptions } from "@/lib/guest-email";

type ReminderEvent = Pick<Event, "id" | "title" | "event_date" | "event_timezone" | "location_name" | "slug" | "status" | "tier" | "host_name">;
type ReminderGuest = Pick<Guest, "id" | "name" | "email" | "phone" | "invite_status" | "invite_token" | "reminder_sent_at" | "phone_invalid_at">;

type RouteParams = { params: Promise<{ eventId: string }> };

export async function POST(request: NextRequest, { params }: RouteParams) {
  try {
    const { eventId } = await params;
    const auth = await requireEventPermission(eventId, 'send_messages');
    if (auth.error) return auth.error;
    const user = auth.user;

    // CASL: the host must say these guests expect to hear from them.
    if (contactConfirmationError(await request.json().catch(() => null))) {
      return NextResponse.json({ error: CONTACT_CONFIRMATION_MESSAGE }, { status: 400 });
    }

    const { success: rateLimitOk } = await rateLimit(`send-reminders:${user.id}`, { max: 5, windowSeconds: 3600 });
    if (!rateLimitOk) {
      return NextResponse.json({ error: "Too many send requests. Please wait before sending again." }, { status: 429 });
    }

    // Ownership + status check
    const event = await queryOne<ReminderEvent & { user_id: string }>(
      'SELECT id, user_id, title, event_date, event_timezone, location_name, slug, status, tier, host_name FROM events WHERE id = $1',
      [eventId]
    );

    if (!event) {
      return NextResponse.json({ error: "Event not found" }, { status: 404 });
    }

    if (event.status !== "published") {
      return NextResponse.json(
        { error: "Event must be published before sending reminders" },
        { status: 400 }
      );
    }

    // Fetch guests that have been invited but not reminded
    // Only invited guests with no reply yet: declined and replied guests are skipped.
    const candidates = await query<ReminderGuest & { rsvp_status: string | null }>(
      `SELECT g.id, g.name, g.email, g.phone, g.invite_status, g.invite_token, g.reminder_sent_at, g.phone_invalid_at,
              (SELECT r.status FROM rsvp_responses r WHERE r.guest_id = g.id ORDER BY r.updated_at DESC NULLS LAST LIMIT 1) AS rsvp_status
       FROM guests g
       WHERE g.event_id = $1 AND g.invite_status IN ('sent', 'accepted') AND g.reminder_sent_at IS NULL`,
      [eventId]
    );
    const guests = candidates.filter((guest) => isReminderTarget(guest, guest.rsvp_status));

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";
    // Declared before the guest filter below reads it (it previously threw a
    // ReferenceError because it was declared after use).
    const accountPlan = await getUserTier(event.user_id);
    const smsEnabled = isTwilioConfigured() && canUseFeature(accountPlan, event.tier as EventTier, "smsInvites");
    const suppressions = await getCommunicationSuppressions(event.user_id);
    const branding = await getEventBranding(eventId);
    const sender = await getGuestEmailSender(event, branding);
    const sendableGuests = guests.map((guest) => {
      const email = guest.email && !isCommunicationSuppressed(suppressions, "email", guest.email)
        ? guest.email
        : null;
      let phone = smsEnabled && !guest.phone_invalid_at ? guest.phone : null;
      if (phone) {
        const validation = validateAndFormatPhone(phone);
        if (validation.valid && validation.formatted && isCommunicationSuppressed(suppressions, "sms", validation.formatted)) phone = null;
      }
      return { ...guest, email, phone };
    }).filter((guest) => guest.email || guest.phone);
    if (sendableGuests.length === 0) {
      return NextResponse.json({ sent: 0, failed: 0, sms_sent: 0, sms_failed: 0 });
    }

    const reminderUrl = (guest: ReminderGuest) => guest.invite_token
      ? `${siteUrl}/e/${event.slug}?t=${guest.invite_token}`
      : `${siteUrl}/e/${event.slug}`;
    const smsMetered = smsEnabled && isSmsMetered(accountPlan, event.tier as string);
    if (smsMetered) {
      const requiredSegments = sendableGuests.reduce((total, guest) => total + (guest.phone
        ? countSmsSegments(buildReminderSms({ signature: smsSignature(branding), guestName: guest.name, eventTitle: event.title, eventDate: event.event_date, eventTimezone: event.event_timezone, rsvpUrl: reminderUrl(guest) }))
        : 0), 0);
      const decision = decideSmsSend(true, await getSmsBalance(eventId), requiredSegments);
      if (!decision.allowed) {
        return NextResponse.json({ error: smsAllowanceMessage(decision), code: "SMS_ALLOWANCE_EXCEEDED" }, { status: 402 });
      }
    }

    // Atomically claim target guests before sending so concurrent requests cannot double-remind.
    const claimedRows = await query<{ id: string }>(
      `UPDATE guests SET reminder_sent_at = ${SQL_NOW}, updated_at = ${SQL_NOW}
        WHERE event_id = $1 AND invite_status IN ('sent', 'accepted') AND reminder_sent_at IS NULL
          AND id IN (SELECT value FROM json_each($2))
        RETURNING id`,
      [eventId, sendableGuests.map((g) => g.id)],
    );
    const claimedSet = new Set(claimedRows.map((r) => r.id));
    const claimedGuests = sendableGuests.filter((g) => claimedSet.has(g.id));
    if (claimedGuests.length === 0) {
      return NextResponse.json({ sent: 0, failed: 0, sms_sent: 0, sms_failed: 0 });
    }

    // Count against the owner's daily email allowance before anything is sent.
    const emailCount = claimedGuests.filter((guest) => guest.email).length;
    const emailQuota = await reserveEmailQuota(event.user_id, emailCount);
    if (!emailQuota.success) {
      await query(
        `UPDATE guests SET reminder_sent_at = NULL, updated_at = ${SQL_NOW}
          WHERE event_id = $1 AND id IN (SELECT value FROM json_each($2))`,
        [eventId, claimedGuests.map((g) => g.id)],
      );
      return NextResponse.json(
        { error: emailQuotaMessage(emailCount, emailQuota.remaining, emailQuota.limit), code: "EMAIL_DAILY_LIMIT" },
        { status: 429 }
      );
    }

    await recordGuestContactConfirmation(eventId, user.id, "reminders", claimedGuests.length);

    const BATCH_SIZE = 10;
    let sent = 0;
    let failed = 0;
    let smsSent = 0;
    let smsFailed = 0;

    for (let i = 0; i < claimedGuests.length; i += BATCH_SIZE) {
      const batch = claimedGuests.slice(i, i + BATCH_SIZE);
      const batchFailedIds: string[] = [];

      const results = await Promise.allSettled(
        batch.map(async (guest) => {
          const rsvpUrl = reminderUrl(guest);

          let emailOk = false;
          let smsOk = false;
          const errors: Array<{ type: 'email' | 'sms'; message: string }> = [];

          if (guest.email) {
            const { compliance, headers } = guestEmailCompliance(sender, guest.email);
            const { subject, html } = buildReminderEmail({ brand: emailBrand(branding), compliance,
              guestName: guest.name,
              eventTitle: event.title,
              eventDate: event.event_date,
              eventTimezone: event.event_timezone,
              locationName: event.location_name,
              rsvpUrl,
            });

            try {
              const result = await sendEmail({ ...guestEmailSendOptions(branding, sender), headers,
                to: guest.email,
                subject,
                html,
              });
              emailOk = true;

              await logSendSuccess(eventId, 'email', guest.email, {
                guestId: guest.id,
                subject,
                provider: 'mailgun',
                providerMessageId: result.id,
              });
            } catch (error) {
              const message = error instanceof Error ? error.message : 'Email send failed';
              errors.push({ type: 'email', message });
              console.error(`[REMINDER EMAIL FAILED] guest=${guest.id}:`, message);

              await logSendFailure(eventId, 'email', guest.email, message, {
                guestId: guest.id,
                subject: `Reminder: ${event.title}`,
                provider: 'mailgun',
              });
            }
          }

          if (guest.phone && smsEnabled) {
            // Validate and format phone number
            const phoneValidation = validateAndFormatPhone(guest.phone);

            if (!phoneValidation.valid) {
              await query(`UPDATE guests SET phone_invalid_at = ${SQL_NOW}, updated_at = ${SQL_NOW} WHERE id = $1`, [guest.id]);
              errors.push({ type: 'sms', message: phoneValidation.error || 'Invalid phone number' });
              console.error(`[REMINDER SMS INVALID] guest=${guest.id}:`, phoneValidation.error);

              await logSendFailure(eventId, 'sms', guest.phone, phoneValidation.error || 'Invalid phone', {
                guestId: guest.id,
              });
            } else {
              const formattedPhone = phoneValidation.formatted!;
              const smsBody = buildReminderSms({ signature: smsSignature(branding),
                guestName: guest.name,
                eventTitle: event.title,
                eventDate: event.event_date,
                eventTimezone: event.event_timezone,
                rsvpUrl,
              });
              const smsSegments = countSmsSegments(smsBody);
              const reservationRef = smsMetered ? `reserve:reminder:${guest.id}:${randomUUID()}` : null;

              try {
                assertApprovedRecipient(formattedPhone);
                await guardGuestSms({ to: formattedPhone, body: smsBody, ownerUserId: event.user_id });
                if (smsMetered && reservationRef) {
                  const reserved = await reserveSmsSegments(eventId, smsSegments, reservationRef);
                  if (!reserved.allowed) throw new Error("SMS allowance used up for this event");
                }
                const twilioClient = getTwilioClient();
                const result = await twilioClient.messages.create({
                  body: smsBody,
                  to: formattedPhone,
                  ...getTwilioSendOptions(),
                });
                smsOk = true;
                if (smsMetered && reservationRef) {
                  await query(
                    "UPDATE event_sms_ledger SET reference = $1 WHERE event_id = $2 AND reference = $3",
                    [`twilio:${result.sid}`, eventId, reservationRef],
                  );
                }

                await logSendSuccess(eventId, 'sms', formattedPhone, {
                  guestId: guest.id,
                  provider: 'twilio',
                  providerMessageId: result.sid,
                });
              } catch (error) {
                if (smsMetered && reservationRef) {
                  await releaseSmsReservation(eventId, reservationRef).catch(() => undefined);
                }
                const message = error instanceof Error ? error.message : 'SMS send failed';
                errors.push({ type: 'sms', message });
                console.error(`[REMINDER SMS FAILED] guest=${guest.id}:`, message);

                await logSendFailure(eventId, 'sms', guest.phone, message, {
                  guestId: guest.id,
                  provider: 'twilio',
                });
              }
            }
          }

          return { guestId: guest.id, emailOk, smsOk, hasEmail: !!guest.email, hasPhone: !!guest.phone, errors };
        })
      );

      for (const result of results) {
        if (result.status === "fulfilled") {
          const { guestId, emailOk, smsOk, hasEmail, hasPhone, errors } = result.value;

          if (emailOk) {
            sent++;
          } else if (hasEmail) {
            failed++;
            console.error(`[REMINDER FAILED] Guest ${guestId} email failed:`,
              errors.filter(e => e.type === 'email').map(e => e.message).join(', '));
          }

          if (smsOk) {
            smsSent++;
          } else if (smsEnabled && hasPhone) {
            smsFailed++;
            const smsErrors = errors.filter(e => e.type === 'sms').map(e => e.message).join(', ');
            if (smsErrors) {
              console.error(`[REMINDER SMS FAILED] Guest ${guestId}:`, smsErrors);
            }
          }

          if (!emailOk && !smsOk) batchFailedIds.push(guestId);
        } else {
          console.error('[REMINDER BATCH ERROR] Promise rejected:', result.reason);
        }
      }

      // Release reminder_sent_at only for guests where every attempted channel failed.
      if (batchFailedIds.length > 0) {
        await query(
          `UPDATE guests SET reminder_sent_at = NULL, updated_at = ${SQL_NOW}
            WHERE id IN (SELECT value FROM json_each($1))`,
          [batchFailedIds],
        );
      }
    }

    await query(
      `INSERT INTO event_audit_log (event_id, actor_user_id, action, metadata)
       VALUES ($1, $2, 'reminders_sent', $3)`,
      [eventId, user.id, JSON.stringify({ emailAccepted: sent, emailFailed: failed, smsAccepted: smsSent, smsFailed })]
    );

    return NextResponse.json({ sent, failed, sms_sent: smsSent, sms_failed: smsFailed });
  } catch (error) {
    console.error('[REMINDER SEND ERROR]', error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
