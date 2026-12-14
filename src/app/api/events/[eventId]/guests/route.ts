import { NextResponse } from "next/server";
import { requireEventPermission } from '@/lib/auth/event-api-access';
import { batch, query, queryOne } from "@/lib/db/client";
import { abortCode, guard, type Statement } from "@/lib/db/sqlite-dialect";
import { guestSchema } from "@/lib/validations";
import { getEffectiveEventLimits, type EventTier } from "@/lib/entitlements";
import { getUserTier } from "@/lib/subscription";
import { guestLimitError } from "@/lib/upgrade-offers";
import { recordActivationEventSafely } from "@/lib/analytics/activation-events";
import { validateAndFormatPhone } from "@/lib/phone-validation";
import type { CountryCode } from "libphonenumber-js";
import { deduplicateGuestImport } from "@/lib/guest-import";
import { listCheckInGuests } from "@/lib/check-in-store";

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 500;

function parsePagination(request: Request) {
  const url = new URL(request.url);
  const limit = Math.min(
    Math.max(parseInt(url.searchParams.get("limit") || String(DEFAULT_LIMIT), 10) || DEFAULT_LIMIT, 1),
    MAX_LIMIT
  );
  const offset = Math.max(parseInt(url.searchParams.get("offset") || "0", 10) || 0, 0);
  return { limit, offset };
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  try {
    const { eventId } = await params;
    const url = new URL(request.url);
    const format = url.searchParams.get("format");
    const auth = await requireEventPermission(
      eventId,
      format === "check-in-csv" ? "export_responses" : "view_guest_contacts",
    );
    if (auth.error) return auth.error;

    if (format === "check-in-csv") {
      const attendees = await listCheckInGuests({ query }, eventId);
      const escapeCell = (value: string) => {
        let safe = value.replace(/"/g, '""');
        if (/^[=+\-@\t\r]/.test(safe)) safe = `'${safe}`;
        return `"${safe}"`;
      };
      const rows = attendees.map((guest) => [
        guest.name,
        guest.rsvp_status,
        String(guest.headcount),
        guest.source === "public_rsvp" ? "Shared link" : "Invited / walk-in",
        guest.checked_in_at ? "Checked in" : "Not checked in",
      ].map(escapeCell).join(","));
      const csv = [
        "Name,RSVP Status,Headcount,Source,Check-in Status",
        ...rows,
      ].join("\n");

      await query(
        `INSERT INTO event_audit_log (event_id, actor_user_id, action, metadata)
         VALUES ($1, $2, 'guest_check_in_fallback_exported', $3)`,
        [eventId, auth.user.id, JSON.stringify({ count: attendees.length, format: "check-in-csv" })],
      );

      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="check-in-fallback-${eventId}.csv"`,
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const { limit, offset } = parsePagination(request);

    // Exclude sensitive token/error fields from list payloads.
    // Walk-ins have rsvp_status = 'attending' with no rsvp_responses row;
    // NULLIF(guests.rsvp_status, 'pending') keeps pending invited guests NULL.
    const guests = await query(
      `SELECT id, event_id, name, email, phone, notes, invite_status, invite_sent_at,
              reminder_sent_at, tags, created_at, updated_at,
              COALESCE(
                (SELECT r.status FROM rsvp_responses r WHERE r.event_id = guests.event_id AND r.guest_id = guests.id
                 ORDER BY r.updated_at DESC NULLS LAST, r.created_at DESC LIMIT 1),
                NULLIF(guests.rsvp_status, 'pending')
              ) AS reply_status
       FROM guests
       WHERE event_id = $1
       ORDER BY created_at DESC
       LIMIT $2 OFFSET $3`,
      [eventId, limit, offset]
    );

    const countRow = await queryOne<{ count: number }>(
      'SELECT COUNT(*) AS count FROM guests WHERE event_id = $1',
      [eventId]
    );

    // Keep array response for existing clients; expose pagination via headers
    return NextResponse.json(guests, {
      headers: {
        'X-Total-Count': String(countRow?.count ?? 0),
        'X-Limit': String(limit),
        'X-Offset': String(offset),
      },
    });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ eventId: string }> }
) {
  try {
    const { eventId } = await params;
    const body = await request.json();
    const auth = await requireEventPermission(eventId, 'manage_guests');
    if (auth.error) return auth.error;

    // Verify ownership
    const event = await queryOne<{ id: string; user_id: string; tier: string; beta_guest_limit: number | null }>(
      'SELECT id, user_id, tier, beta_guest_limit FROM events WHERE id = $1',
      [eventId]
    );

    if (!event) return NextResponse.json({ error: "Not found" }, { status: 404 });

    const [accountPlan, countRow] = await Promise.all([
      getUserTier(event.user_id),
      queryOne<{ count: number }>('SELECT COUNT(*) AS count FROM guests WHERE event_id = $1', [eventId]),
    ]);
    const guestLimit = getEffectiveEventLimits(accountPlan, event.tier as EventTier, event.beta_guest_limit).guests;
    if (Number(countRow?.count ?? 0) >= guestLimit) {
      return NextResponse.json(guestLimitError(accountPlan, event.tier, guestLimit), { status: 403 });
    }

    const parsed = guestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid data", details: parsed.error.flatten() }, { status: 400 });
    }

    let phone = parsed.data.phone || null;
    if (phone) {
      const validation = validateAndFormatPhone(phone, (process.env.DEFAULT_COUNTRY || "US") as CountryCode);
      if (!validation.valid || !validation.formatted) {
        return NextResponse.json({ error: validation.error || "Invalid phone number" }, { status: 400 });
      }
      phone = validation.formatted;
    }

    const existingContacts = await query<{ email: string | null; phone: string | null }>(
      'SELECT email, phone FROM guests WHERE event_id = $1',
      [eventId],
    );
    const prepared = deduplicateGuestImport([{
      name: parsed.data.name.trim(),
      email: parsed.data.email?.trim().toLowerCase() || null,
      phone,
      notes: parsed.data.notes?.trim() || null,
    }], existingContacts);
    if (prepared.duplicates.length > 0) {
      return NextResponse.json(
        { error: prepared.duplicates[0].reason },
        { status: 409 },
      );
    }

    const candidate = prepared.accepted[0];
    const statements: Statement[] = [
      guard("(SELECT COUNT(*) FROM guests WHERE event_id = $1) < $2", [eventId, guestLimit], "guest_limit"),
    ];
    if (candidate.email) {
      statements.push(
        guard(
          "NOT EXISTS (SELECT 1 FROM guests WHERE event_id = $1 AND email IS NOT NULL AND LOWER(TRIM(email)) = LOWER($2))",
          [eventId, candidate.email],
          "duplicate_email",
        ),
      );
    }
    if (candidate.phone) {
      statements.push(
        guard(
          "NOT EXISTS (SELECT 1 FROM guests WHERE event_id = $1 AND phone IS NOT NULL AND phone = $2)",
          [eventId, candidate.phone],
          "duplicate_phone",
        ),
      );
    }
    statements.push({
      text: 'INSERT INTO guests (event_id, name, email, phone, notes) VALUES ($1, $2, $3, $4, $5) RETURNING id, event_id, name, email, phone, notes, invite_status, created_at',
      params: [eventId, candidate.name, candidate.email, candidate.phone, candidate.notes],
    });

    let guest: unknown;
    try {
      const results = await batch(statements);
      guest = results[results.length - 1][0];
    } catch (error) {
      const code = abortCode(error);
      if (code === "guest_limit") {
        return NextResponse.json(guestLimitError(accountPlan, event.tier, guestLimit), { status: 403 });
      }
      if (code === "duplicate_email") {
        return NextResponse.json({ error: "A guest with this email is already on the list." }, { status: 409 });
      }
      if (code === "duplicate_phone") {
        return NextResponse.json({ error: "A guest with this phone number is already on the list." }, { status: 409 });
      }
      throw error;
    }

    await recordActivationEventSafely({
      name: "first_guest_added",
      userId: event.user_id,
      eventId,
      metadata: { source: "manual" },
    });

    return NextResponse.json(guest, { status: 201 });
  } catch {
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
