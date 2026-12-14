import { NextRequest, NextResponse } from 'next/server';
import { requireEventPermission } from '@/lib/auth/event-api-access';
import { queryOne } from '@/lib/db/client';
import { SQL_NOW } from '@/lib/db/sqlite-dialect';
import { getPublicationReadiness, type PublicationCandidate } from '@/lib/publication-readiness';
import { withDefaultInvitationCopy, type InvitationCopyInput } from '@/lib/invitation-defaults';
import { afterEventPublished } from '@/lib/event-lifecycle';
import { desiredPublishStatus } from '@/lib/publish-request';

type RouteParams = { params: Promise<{ eventId: string }> };

export async function POST(
  request: NextRequest,
  { params }: RouteParams
) {
  try {
    const { eventId } = await params;
    const auth = await requireEventPermission(eventId, 'edit_event');
    if (auth.error) return auth.error;
    const user = auth.user;

    // Fetch the current event to get its status
    const event = await queryOne<PublicationCandidate & InvitationCopyInput & { id: string; status: string }>(
      `SELECT id, status, title, event_date, event_end_date, location_name, max_attendees,
              invitation_headline, invitation_body, rsvp_deadline, event_brief, host_name, event_timezone
         FROM events WHERE id = $1`,
      [eventId]
    );

    if (!event) {
      return NextResponse.json(
        { error: 'Event not found' },
        { status: 404 }
      );
    }

    if (event.status === 'archived') {
      return NextResponse.json(
        { error: 'Archived events cannot be published directly. Use Repeat event to create a reviewed new draft.' },
        { status: 409 },
      );
    }

    // `{ publish: true | false }` says which state the host wants; no body keeps the old toggle.
    const newStatus = desiredPublishStatus(event.status, await request.json().catch(() => null));
    if (newStatus === event.status) {
      // Already there (for example a second tab): change nothing.
      const current = await queryOne('SELECT * FROM events WHERE id = $1', [eventId]);
      return NextResponse.json(current);
    }
    if (newStatus === 'published') {
      const readiness = getPublicationReadiness(event);
      if (!readiness.ready) {
        return NextResponse.json(
          { error: 'Event is not ready to publish', blockers: readiness.blockers },
          { status: 400 },
        );
      }
    }

    // Guests should never see empty invitation copy: fill blanks when publishing.
    const filled = newStatus === 'published' ? withDefaultInvitationCopy(event) : event;
    const copyChanged =
      filled.invitation_headline !== event.invitation_headline ||
      filled.invitation_body !== event.invitation_body;
    const updatedEvent = copyChanged
      ? await queryOne(
          `UPDATE events SET status = $1, invitation_headline = $3, invitation_body = $4, updated_at = ${SQL_NOW} WHERE id = $2 RETURNING *`,
          [newStatus, eventId, filled.invitation_headline, filled.invitation_body]
        )
      : await queryOne(
          `UPDATE events SET status = $1, updated_at = ${SQL_NOW} WHERE id = $2 RETURNING *`,
          [newStatus, eventId]
        );

    if (!updatedEvent) {
      return NextResponse.json(
        { error: 'Failed to update event status' },
        { status: 500 }
      );
    }

    if (newStatus === 'published') {
      await afterEventPublished({ eventId, userId: user.id, source: 'dashboard' });
    }

    return NextResponse.json(updatedEvent);
  } catch {
    return NextResponse.json(
      { error: 'Internal server error' },
      { status: 500 }
    );
  }
}
