import { NextRequest, NextResponse } from "next/server";
import { query } from "@/lib/db/client";
import { isAuthorizedCron } from "@/lib/auth/cron-auth";
import { SQL_NOW } from "@/lib/db/sqlite-dialect";
import { isEmailConfigured, sendEmail } from "@/lib/email";
import { reserveEmailQuota } from "@/lib/email-quota";
import { buildReminderEmail } from "@/lib/email-templates";
import { buildReminderSms } from "@/lib/sms-templates";
import { isTwilioConfigured, getTwilioClient, getTwilioSendOptions } from "@/lib/twilio";
import { validateAndFormatPhone } from "@/lib/phone-validation";
import { logSendSuccess, logSendFailure } from "@/lib/email-logger";
import { assertApprovedRecipient } from "@/lib/communications-safety";
import { getCommunicationSuppressions, isCommunicationSuppressed } from "@/lib/communication-suppressions";
import { getUserTier } from "@/lib/subscription";
import { canUseFeature, type EventTier } from "@/lib/entitlements";
import { countSmsSegments } from "@/lib/messages/cost-estimate";
import { randomUUID } from "node:crypto";
import { isSmsMetered, releaseSmsReservation, reserveSmsSegments } from "@/lib/sms-allowance";
import { guardGuestSms } from "@/lib/sms-guard";
import { emailBrand, getEventBranding, smsSignature } from "@/lib/brands";
import { REMINDER_TARGET_SQL } from "@/lib/reminder-targets";
import { claimRemindersStatement, releaseRemindersStatement, reminderClaimOutcome, REMINDER_MAX_ATTEMPTS } from "@/lib/reminder-retry";
import { getGuestEmailSender, guestEmailCompliance, guestEmailSendOptions } from "@/lib/guest-email";

/**
 * Cron job endpoint for sending automatic reminders
 * This endpoint is designed to be called by Coolify's cron feature
 * or any external cron service (e.g., cron-job.org, GitHub Actions)
 *
 * Query params:
 * - secret: Cron secret for authentication (CRON_SECRET env var)
 * - dryRun: If true, only returns what would be sent without actually sending
 *
 * Environment variables:
 * - CRON_SECRET: Secret key to authenticate cron requests
 * - REMINDER_HOURS_BEFORE: Hours before event to send reminders (default: 48)
 * - REMINDER_CHECK_WINDOW_HOURS: Window to check for events (default: 24)
 */

interface GuestWithResponse {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  phone_invalid_at: string | null;
  invite_token: string | null;
  reminder_sent_at: string | null;
  rsvp_status: string | null;
}

interface EventRow {
  id: string;
  title: string;
  event_date: string;
  location_name: string | null;
  slug: string;
  tier: string;
  user_id: string;
  host_name: string | null;
}

export async function GET(request: NextRequest) {
  try {
    // Check cron secret for authentication (Bearer token or query param for backwards compat)
    const { searchParams } = new URL(request.url);
    const dryRun = searchParams.get("dryRun") === "true";

    if (!process.env.CRON_SECRET) {
      console.error("[CRON] CRON_SECRET environment variable not set");
      return NextResponse.json(
        { error: "Cron secret not configured" },
        { status: 500 }
      );
    }

    if (!isAuthorizedCron(request)) {
      return NextResponse.json(
        { error: "Unauthorized" },
        { status: 401 }
      );
    }

    // With no provider, every reminder would fail: skip the run until one is set up.
    if (!isEmailConfigured() && !isTwilioConfigured()) {
      return NextResponse.json({ success: true, eventsChecked: 0, remindersSent: 0, dryRun, skipped: "no_provider" });
    }

    // Get reminder timing configuration
    const hoursBefore = parseInt(process.env.REMINDER_HOURS_BEFORE || "48", 10);
    const checkWindowHours = parseInt(process.env.REMINDER_CHECK_WINDOW_HOURS || "24", 10);

    const now = new Date();
    const windowStart = new Date(now.getTime() + (hoursBefore - checkWindowHours) * 60 * 60 * 1000);
    const windowEnd = new Date(now.getTime() + hoursBefore * 60 * 60 * 1000);

    console.log(`[CRON] Checking for events between ${windowStart.toISOString()} and ${windowEnd.toISOString()}`);

    // Find published events with auto_reminders enabled happening in the window
    const events = await query<EventRow & { event_timezone: string }>(
      `SELECT id, title, event_date, event_timezone, location_name, slug, tier, user_id, host_name
       FROM events
       WHERE status = $1 AND auto_reminders = 1
         AND event_date >= $2 AND event_date <= $3
       ORDER BY event_date ASC`,
      ["published", windowStart, windowEnd]
    );

    if (!events || events.length === 0) {
      console.log("[CRON] No events found requiring reminders");
      return NextResponse.json({
        success: true,
        eventsChecked: 0,
        remindersSent: 0,
        dryRun,
        window: {
          start: windowStart.toISOString(),
          end: windowEnd.toISOString(),
        },
      });
    }

    console.log(`[CRON] Found ${events.length} events requiring reminders`);

    const siteUrl = process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app";
    const smsEnabled = isTwilioConfigured();

    const results: Array<{
      eventId: string;
      eventTitle: string;
      guestsNotified: number;
      emailsSent: number;
      smsSent: number;
      errors: string[];
    }> = [];

    // Process each event
    for (const event of events) {
      console.log(`[CRON] Processing event ${event.id}`);

      // Fetch guests who were actually invited (invite_status 'sent' or 'accepted'), have
      // not been reminded yet, have not declined, and have an email or phone.
      // Never-invited guests must not get a reminder for an invitation they
      // never received.
      const rawGuests = await query<GuestWithResponse>(
        `SELECT g.id, g.name, g.email, g.phone, g.phone_invalid_at, g.invite_token, g.reminder_sent_at,
                r.status as rsvp_status
         FROM guests g
         LEFT JOIN (
           -- Each guest's latest response only.
           SELECT guest_id, status,
                  ROW_NUMBER() OVER (PARTITION BY guest_id ORDER BY updated_at DESC NULLS LAST, created_at DESC) AS response_rank
           FROM rsvp_responses
           WHERE guest_id IN (SELECT id FROM guests WHERE event_id = $1)
         ) r ON r.guest_id = g.id AND r.response_rank = 1
         WHERE g.event_id = $1
           AND ${REMINDER_TARGET_SQL}
           AND COALESCE(g.reminder_attempts, 0) < $2
           AND (g.email IS NOT NULL OR g.phone IS NOT NULL)`,
        [event.id, REMINDER_MAX_ATTEMPTS]
      );
      const suppressions = await getCommunicationSuppressions(event.user_id);
      const branding = await getEventBranding(event.id);
      const sender = await getGuestEmailSender(event, branding);
      // Same entitlement check as send-invites: the owner's account plan (Pro, beta) or the event's tier.
      const accountPlan = await getUserTier(event.user_id);
      const eventSmsEnabled = smsEnabled && canUseFeature(accountPlan, event.tier as EventTier, "smsInvites");
      // Event Pass events have a finite SMS allowance; segments are reserved atomically in D1 per send.
      const smsMetered = eventSmsEnabled && isSmsMetered(accountPlan, event.tier);
      const guests = rawGuests.map((guest) => {
        const email = guest.email && !isCommunicationSuppressed(suppressions, "email", guest.email)
          ? guest.email
          : null;
        let phone = eventSmsEnabled && !guest.phone_invalid_at ? guest.phone : null;
        if (phone) {
          const validation = validateAndFormatPhone(phone);
          if (validation.valid && validation.formatted && isCommunicationSuppressed(suppressions, "sms", validation.formatted)) phone = null;
        }
        return { ...guest, email, phone };
      }).filter((guest) => guest.email || guest.phone);

      if (!guests || guests.length === 0) {
        console.log(`[CRON] No guests to notify for event ${event.id}`);
        results.push({
          eventId: event.id,
          eventTitle: event.title,
          guestsNotified: 0,
          emailsSent: 0,
          smsSent: 0,
          errors: [],
        });
        continue;
      }

      // Filter guests who haven't declined (either no response or attending/maybe)
      const guestsToNotify = guests.filter((g) => {
        // If no response, include them
        if (!g.rsvp_status) return true;
        // If response is not "not_attending", include them
        return g.rsvp_status !== "not_attending";
      });

      if (guestsToNotify.length === 0) {
        console.log(`[CRON] All guests have declined or been reminded for event ${event.id}`);
        results.push({
          eventId: event.id,
          eventTitle: event.title,
          guestsNotified: 0,
          emailsSent: 0,
          smsSent: 0,
          errors: [],
        });
        continue;
      }

      console.log(`[CRON] Notifying ${guestsToNotify.length} guests for event ${event.id}`);

      if (dryRun) {
        results.push({
          eventId: event.id,
          eventTitle: event.title,
          guestsNotified: guestsToNotify.length,
          emailsSent: guestsToNotify.filter((g) => g.email).length,
          smsSent: guestsToNotify.filter((g) => g.phone && eventSmsEnabled).length,
          errors: [],
        });
        continue;
      }

      // Atomically claim target guests before sending so overlapping cron runs cannot double-remind.
      // Each claim counts as an attempt; guests out of attempts are not claimed again.
      const claim = claimRemindersStatement(event.id, guestsToNotify.map((g) => g.id));
      const claimedRows = await query<{ id: string }>(claim.text, claim.params);
      const claimedSet = new Set(claimedRows.map((r) => r.id));
      const claimedToNotify = guestsToNotify.filter((g) => claimedSet.has(g.id));

      // Send reminders in batches
      const BATCH_SIZE = 10;
      let emailsSent = 0;
      let smsSent = 0;
      const successIds: string[] = [];
      const errors: string[] = [];

      for (let i = 0; i < claimedToNotify.length; i += BATCH_SIZE) {
        const batch = claimedToNotify.slice(i, i + BATCH_SIZE);
        const retryIds: string[] = [];
        const giveUpIds: string[] = [];

        const batchResults = await Promise.allSettled(
          batch.map(async (guest) => {
            const rsvpUrl = guest.invite_token
              ? `${siteUrl}/e/${event.slug}?t=${guest.invite_token}`
              : `${siteUrl}/e/${event.slug}`;

            let emailOk = false;
            let smsOk = false;
            let quotaLimited = false;
            let otherFailure = false;

            // Send email reminder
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

              let emailQuotaHit = false;
              try {
                if (!(await reserveEmailQuota(event.user_id, 1)).success) {
                  emailQuotaHit = true;
                  throw new Error("Daily email limit reached for this account");
                }
                const result = await sendEmail({ ...guestEmailSendOptions(branding, sender), headers,
                  to: guest.email,
                  subject,
                  html,
                });
                emailOk = true;

                await logSendSuccess(event.id, "email", guest.email, {
                  guestId: guest.id,
                  subject,
                  provider: "mailgun",
                  providerMessageId: result.id,
                });
              } catch (error) {
                if (emailQuotaHit) quotaLimited = true;
                else otherFailure = true;
                const message = error instanceof Error ? error.message : "Email send failed";
                console.error(`[CRON] Email failed for guest=${guest.id}:`, message);
                await logSendFailure(event.id, "email", guest.email, message, {
                  guestId: guest.id,
                  subject: `Reminder: ${event.title}`,
                  provider: "mailgun",
                });
              }
            }

            // Send SMS reminder (if the owner's plan or the event's tier includes SMS)
            // Anything that throws here (a database error while reserving SMS segments or
            // logging) must not lose a successful email: count it as a failure instead, so
            // the guest is not released for a retry that would email them a second time.
            try {
              if (guest.phone && eventSmsEnabled) {
                const phoneValidation = validateAndFormatPhone(guest.phone);

                if (phoneValidation.valid && phoneValidation.formatted) {
                  const smsBody = buildReminderSms({ signature: smsSignature(branding),
                    guestName: guest.name,
                    eventTitle: event.title,
                    eventDate: event.event_date,
                    eventTimezone: event.event_timezone,
                    rsvpUrl,
                  });
                  const smsSegments = countSmsSegments(smsBody);
                  const reservationRef = smsMetered ? `reserve:cron-reminder:${guest.id}:${randomUUID()}` : null;

                  let allowed = true;
                  if (smsMetered && reservationRef) {
                    const reserved = await reserveSmsSegments(event.id, smsSegments, reservationRef);
                    allowed = reserved.allowed;
                  }

                  if (!allowed) {
                    quotaLimited = true;
                    await logSendFailure(event.id, "sms", guest.phone, "SMS allowance used up for this event", {
                      guestId: guest.id,
                      provider: "twilio",
                    });
                  } else {
                    try {
                      assertApprovedRecipient(phoneValidation.formatted);
                      await guardGuestSms({ to: phoneValidation.formatted, body: smsBody, ownerUserId: event.user_id });
                      const twilioClient = getTwilioClient();
                      const result = await twilioClient.messages.create({
                        body: smsBody,
                        to: phoneValidation.formatted,
                        ...getTwilioSendOptions(),
                      });
                      smsOk = true;
                      if (smsMetered && reservationRef) {
                        await query(
                          "UPDATE event_sms_ledger SET reference = $1 WHERE event_id = $2 AND reference = $3",
                          [`twilio:${result.sid}`, event.id, reservationRef],
                        );
                      }

                      await logSendSuccess(event.id, "sms", phoneValidation.formatted, {
                        guestId: guest.id,
                        provider: "twilio",
                        providerMessageId: result.sid,
                      });
                    } catch (error) {
                      otherFailure = true;
                      if (smsMetered && reservationRef) {
                        await releaseSmsReservation(event.id, reservationRef).catch(() => undefined);
                      }
                      const message = error instanceof Error ? error.message : "SMS send failed";
                      console.error(`[CRON] SMS failed for guest=${guest.id}:`, message);
                      await logSendFailure(event.id, "sms", guest.phone, message, {
                        guestId: guest.id,
                        provider: "twilio",
                      });
                    }
                  }
                } else {
                  otherFailure = true;
                  await query(`UPDATE guests SET phone_invalid_at = ${SQL_NOW}, updated_at = ${SQL_NOW} WHERE id = $1`, [guest.id]);
                  const errorMsg = phoneValidation.error || "Invalid phone number";
                  console.error(`[CRON] Invalid phone for guest ${guest.id}:`, errorMsg);
                  await logSendFailure(event.id, "sms", guest.phone, errorMsg, {
                    guestId: guest.id,
                  });
                }
              }
            } catch (error) {
              otherFailure = true;
              const message = error instanceof Error ? error.message : "SMS reminder failed";
              console.error(`[CRON] SMS step failed for guest=${guest.id}:`, message);
            }

            return { guestId: guest.id, emailOk, smsOk, quotaLimited, otherFailure };
          })
        );

        // Process batch results
        batchResults.forEach((result, index) => {
          if (result.status === "fulfilled") {
            const { guestId, emailOk, smsOk } = result.value;
            const outcome = reminderClaimOutcome(result.value);
            if (outcome === "sent") {
              successIds.push(guestId);
              if (emailOk) emailsSent++;
              if (smsOk) smsSent++;
            } else if (outcome === "give_up") {
              giveUpIds.push(guestId);
            } else {
              retryIds.push(guestId);
            }
          } else {
            // Something threw before the outcome was known: release the claim so a later run
            // retries (the attempt cap still applies), rather than leaving the guest claimed.
            errors.push(result.reason?.message || "Unknown error");
            retryIds.push(batch[index].id);
          }
        });

        for (const [ids, giveUp] of [[retryIds, false], [giveUpIds, true]] as const) {
          if (ids.length === 0) continue;
          const release = releaseRemindersStatement(ids, giveUp);
          await query(release.text, release.params);
        }
      }

      results.push({
        eventId: event.id,
        eventTitle: event.title,
        guestsNotified: successIds.length,
        emailsSent,
        smsSent,
        errors,
      });

      console.log(`[CRON] Event ${event.id}: ${emailsSent} emails, ${smsSent} SMS sent`);
    }

    const totalEmails = results.reduce((sum, r) => sum + r.emailsSent, 0);
    const totalSms = results.reduce((sum, r) => sum + r.smsSent, 0);
    const totalGuests = results.reduce((sum, r) => sum + r.guestsNotified, 0);

    console.log(`[CRON] Completed: ${totalEmails} emails, ${totalSms} SMS to ${totalGuests} guests across ${events.length} events`);

    return NextResponse.json({
      success: true,
      dryRun,
      eventsChecked: events.length,
      remindersSent: totalGuests,
      emailsSent: totalEmails,
      smsSent: totalSms,
      window: {
        start: windowStart.toISOString(),
        end: windowEnd.toISOString(),
        hoursBefore,
        checkWindowHours,
      },
      results,
    });

  } catch (error) {
    console.error("[CRON] Unexpected error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}

// Also support POST for flexibility with some cron services
export async function POST(request: NextRequest) {
  return GET(request);
}
