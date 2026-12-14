import { formatShortDay } from '@/lib/utils';
import { getCurrentUser } from '@/lib/auth/session';
import { getEventsByUser, getInvitedEvents, getCollaboratingEvents } from '@/lib/events';
import { redirect } from 'next/navigation';
import Link from 'next/link';
import { EventActionsMenu } from '@/components/dashboard/EventActionsMenu';
import { UsageStats } from '@/components/dashboard/UsageStats';
import { UpgradeSuccessToast } from '@/components/events/UpgradeSuccessToast';
import { ProWelcomeToast } from '@/components/dashboard/ProWelcomeToast';
import { EventSearchFilter } from '@/components/dashboard/EventSearchFilter';
import { getUserTier } from '@/lib/subscription';
import { BetaFeedback } from '@/components/dashboard/BetaFeedback';
import { OnboardingChecklist } from '@/components/dashboard/OnboardingChecklist';
import { queryOne } from '@/lib/db/client';
import { BETA_MODE } from '@/lib/constants';
import { canCreateEvent, getEffectiveEventLimits } from '@/lib/entitlements';
import { CheckoutButton } from '@/components/features/UpgradeActions';
import { SealMark } from '@/components/layout/Logo';
import { Calendar, MapPin, Plus } from 'lucide-react';

interface DashboardPageProps {
  searchParams: Promise<{ upgraded?: string; plan?: string; subscribed?: string }>;
}

const COLLABORATION_ROLE_LABELS: Record<string, string> = {
  owner: "Workspace owner",
  manager: "Manager",
  check_in: "Check-in staff",
  viewer: "Viewer",
};
const COLLABORATION_ROLE_RANK: Record<string, number> = {
  owner: 3,
  manager: 2,
  check_in: 1,
  viewer: 0,
};

export default async function DashboardPage({ searchParams }: DashboardPageProps) {
  const { upgraded, plan, subscribed } = await searchParams;
  const user = await getCurrentUser();
  
  // Redirect to login if no user
  if (!user) {
    redirect('/login?redirect=/dashboard');
  }
  
  // Optimized: Using Promise.all to fetch events in parallel reduces TTFB.
  // getInvitedEvents matches by email and phone, and only trusts a verified host email.
  const [myEvents, collaboratingEventsRaw, invitedEvents, accountPlan] = await Promise.all([
    getEventsByUser(user.id),
    getCollaboratingEvents(user.id),
    getInvitedEvents(user),
    getUserTier(user.id),
  ]);

  // A member can have both a direct event role and a workspace role. The
  // query intentionally returns both access paths; present one row using the
  // most privileged role so shared events never appear twice on the dashboard.
  const collaboratingEvents = Array.from(
    collaboratingEventsRaw.reduce((events, event) => {
      const existing = events.get(event.id);
      if (!existing || (COLLABORATION_ROLE_RANK[event.access_role] ?? -1) > (COLLABORATION_ROLE_RANK[existing.access_role] ?? -1)) {
        events.set(event.id, event);
      }
      return events;
    }, new Map<string, (typeof collaboratingEventsRaw)[number]>()).values(),
  );
  
  const allEvents = Array.from(new Map([...myEvents, ...collaboratingEvents, ...invitedEvents].map((event) => [event.id, event])).values());
  const activeOwnedEvents = myEvents.filter((event) => event.status !== 'archived');
  const firstOwnedEvent = activeOwnedEvents[0];
  const [onboarding, guestUsage] = await Promise.all([
    firstOwnedEvent ? queryOne<{ guest_count: number }>(
      `SELECT COUNT(*) AS guest_count
         FROM guests WHERE event_id = $1`,
      [firstOwnedEvent.id],
    ) : null,
    queryOne<{ largest_event_guest_count: number }>(
      `SELECT COALESCE(MAX(event_guest_count), 0) AS largest_event_guest_count
         FROM (
           SELECT COUNT(guests.id) AS event_guest_count
             FROM events
             LEFT JOIN guests ON guests.event_id = events.id
            WHERE events.user_id = $1 AND events.status <> 'archived'
            GROUP BY events.id
         ) active_event_usage`,
      [user.id],
    ),
  ]);

  return (
    <div className="min-h-screen bg-cotton">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {!BETA_MODE && plan && (
          <div className="mb-6 rounded-2xl border border-border bg-white p-5 text-ink">
            <p className="font-semibold">Continue with {plan === 'pro_annual' ? 'SealSend Pro' : plan === 'event_pass' ? 'Event Pass' : `${plan.charAt(0).toUpperCase()}${plan.slice(1)}`}</p>
            <p className="mt-1 text-sm text-neutral-600">
              {plan === 'pro_annual'
                ? 'Review the annual plan and continue to secure Stripe checkout.'
                : 'Create your event first, then apply this one-time event upgrade.'}
            </p>
            {plan === 'pro_annual' ? (
              accountPlan === 'pro_annual'
                ? <p className="mt-3 text-sm font-medium text-ink">You already have SealSend Pro.</p>
                : <CheckoutButton plan="pro_annual" variant="secondary" className="mt-3">Continue to Pro checkout</CheckoutButton>
            ) : (
              <Link href={`/events/new?plan=${encodeURIComponent(plan)}`} className="mt-3 inline-flex min-h-11 items-center rounded-lg border border-input bg-white px-4 text-sm font-medium text-ink hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2">
                Create your event
              </Link>
            )}
          </div>
        )}
        {/* Header */}
        <div className="mb-8">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div className="min-w-0">
              <h1 className="font-display text-4xl text-ink">Your events</h1>
            </div>
            {allEvents.length > 0 && (
              <Link
                href="/events/new"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink px-5 text-sm font-medium text-white transition-colors hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
              >
                <Plus className="h-5 w-5" aria-hidden />
                Create event
              </Link>
            )}
          </div>
        </div>

        {/* My Events Section */}
        {myEvents.length > 0 && (
          <div className="mb-8 overflow-hidden rounded-2xl border border-border bg-white">
            <div className="border-b border-border px-4 py-5 sm:px-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-ink">Hosting</h2>
                </div>
                {myEvents.length > 3 && <EventSearchFilter />}
              </div>
            </div>
            <ul className="divide-y divide-border" id="my-events-list">
              {myEvents.map((event) => (
                <li key={event.id} className="flex items-center justify-between hover:bg-neutral-50">
                  <Link href={`/events/${event.id}`} className="block flex-1 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink">
                    <div className="px-4 py-4 sm:px-6">
                      <div className="flex items-center justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center">
                            <p className="break-words text-sm font-semibold text-ink">
                              {event.title}
                            </p>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                            <div className="flex items-center text-sm text-neutral-600">
                              <Calendar className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span>
                                {event.event_date ? formatShortDay(event.event_date, event.event_timezone) : 'No date set'}
                              </span>
                            </div>
                            <div className="flex min-w-0 items-center text-sm text-neutral-600">
                              <MapPin className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span className="truncate">{event.location_name || 'No location'}</span>
                            </div>
                          </div>
                        </div>
                        <div className="ml-4 flex-shrink-0">
                          <span className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${
                            event.status === 'published'
                              ? 'bg-success-50 text-success-700'
                              : event.status === 'draft'
                              ? 'bg-warning-50 text-neutral-700 ring-1 ring-inset ring-warning-500/40'
                              : 'bg-neutral-100 text-neutral-700'
                          }`}>
                            {event.status}
                          </span>
                        </div>
                      </div>
                    </div>
                  </Link>
                  <div className="px-4 py-4 sm:px-2">
                    <EventActionsMenu
                      eventId={event.id}
                      eventTitle={event.title}
                      eventTimezone={event.event_timezone}
                      eventStatus={event.status}
                      canKeepCurrentActive={accountPlan === 'pro_annual'}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Collaborating Events Section */}
        {collaboratingEvents.length > 0 && (
          <div className="mb-8 overflow-hidden rounded-2xl border border-border bg-white">
            <div className="border-b border-border px-4 py-5 sm:px-6">
              <h2 className="text-lg font-semibold text-ink">Collaborating events</h2>
              <p className="mt-1 max-w-2xl text-sm text-neutral-600">
                Events shared with you through a workspace or event team
              </p>
            </div>
            <ul className="divide-y divide-border">
              {collaboratingEvents.map((event) => (
                <li key={event.id} className="flex items-center justify-between hover:bg-neutral-50">
                  <Link href={`/events/${event.id}`} className="block min-w-0 flex-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink">
                    <div className="px-4 py-4 sm:px-6">
                      <div className="flex items-center justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <p className="break-words text-sm font-semibold text-ink">{event.title}</p>
                            <span className="inline-flex shrink-0 items-center rounded-md border border-border bg-neutral-50 px-2 py-0.5 text-xs font-medium text-neutral-700">
                              {COLLABORATION_ROLE_LABELS[event.access_role] ?? event.access_role}
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                            <div className="flex items-center text-sm text-neutral-600">
                              <Calendar className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span>{event.event_date ? formatShortDay(event.event_date, event.event_timezone) : "No date set"}</span>
                            </div>
                            <div className="flex min-w-0 items-center text-sm text-neutral-600">
                              <MapPin className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span className="truncate">{event.location_name || "No location"}</span>
                            </div>
                          </div>
                        </div>
                        <span className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 text-xs font-medium capitalize ${
                          event.status === "published"
                            ? "bg-success-50 text-success-700"
                            : event.status === "draft"
                            ? "bg-warning-50 text-neutral-700 ring-1 ring-inset ring-warning-500/40"
                            : "bg-neutral-100 text-neutral-700"
                        }`}>
                          {event.status}
                        </span>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Invited Events Section */}
        {invitedEvents.length > 0 && (
          <div className="mb-8 overflow-hidden rounded-2xl border border-border bg-white">
            <div className="border-b border-border px-4 py-5 sm:px-6">
              <h2 className="text-lg font-semibold text-ink">Events I&apos;m invited to</h2>
              <p className="mt-1 max-w-2xl text-sm text-neutral-600">
                Events you&apos;ve been invited to as a guest
              </p>
            </div>
            <ul className="divide-y divide-border">
              {invitedEvents.map((event) => (
                <li key={event.id}>
                  <Link href={`/e/${event.slug}`} className="block hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ink">
                    <div className="px-4 py-4 sm:px-6">
                      <div className="flex items-center justify-between">
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center">
                            <p className="break-words text-sm font-semibold text-ink">
                              {event.title}
                            </p>
                            <span className="ml-2 inline-flex items-center rounded-md bg-success-50 px-2 py-0.5 text-xs font-medium text-success-700">
                              Invited
                            </span>
                          </div>
                          <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1">
                            <div className="flex items-center text-sm text-neutral-600">
                              <Calendar className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span>
                                {event.event_date ? formatShortDay(event.event_date, event.event_timezone) : 'No date set'}
                              </span>
                            </div>
                            <div className="flex min-w-0 items-center text-sm text-neutral-600">
                              <MapPin className="mr-1.5 h-4 w-4 shrink-0 text-neutral-500" aria-hidden />
                              <span className="truncate">{event.location_name || 'No location'}</span>
                            </div>
                          </div>
                        </div>
                        <div className="ml-4 flex-shrink-0">
                          <span className="inline-flex items-center rounded-full border border-border bg-neutral-50 px-2.5 py-0.5 text-xs font-medium text-neutral-700">
                            Guest view
                          </span>
                        </div>
                      </div>
                    </div>
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Empty State */}
        {allEvents.length === 0 && (
          <div className="mb-8 rounded-2xl border border-border bg-white px-6 py-14 text-center">
            <SealMark className="mx-auto h-16 w-16" />
            <h2 className="mt-5 text-lg font-semibold text-ink">No events yet</h2>
            <p className="mx-auto mt-2 max-w-md text-sm text-neutral-600">
              Create your first event to write the invitation, add guests and track every reply in one place.
            </p>
            <div className="mt-6">
              <Link
                href="/events/new"
                className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink px-5 text-sm font-medium text-white transition-colors hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2"
              >
                <Plus className="h-5 w-5" aria-hidden />
                Create event
              </Link>
            </div>
          </div>
        )}
        {firstOwnedEvent && <OnboardingChecklist
          event={{
            id: firstOwnedEvent.id,
            eventDate: firstOwnedEvent.event_date,
            locationName: firstOwnedEvent.location_name,
            status: firstOwnedEvent.status,
          }}
          hasGuest={Number(onboarding?.guest_count ?? 0) > 0}
        />}

        <details className="mb-8 rounded-2xl border border-border bg-white">
          <summary className="flex min-h-11 cursor-pointer items-center px-5 text-sm font-medium text-ink">Plan and limits</summary>
          <UsageStats
            tier={accountPlan === 'pro_annual' ? 'SealSend Pro' : accountPlan === 'beta' ? 'Free beta' : 'free'}
            eventsUsed={activeOwnedEvents.length}
            eventsLimit={canCreateEvent(accountPlan, Number.MAX_SAFE_INTEGER) ? -1 : 1}
            guestsUsed={Number(guestUsage?.largest_event_guest_count ?? 0)}
            guestsLimit={getEffectiveEventLimits(accountPlan, 'free').guests}
          />
        </details>
        <BetaFeedback />
        {upgraded === 'true' && <UpgradeSuccessToast />}
        {subscribed === 'pro' && <ProWelcomeToast />}
      </div>
    </div>
  );
}
