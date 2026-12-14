import type { Metadata } from 'next';
import { StartScreen } from '@/components/events/builder/StartScreen';
import { isAiChatConfigured } from '@/lib/ai/provider';
import { isAiCoverConfigured } from '@/lib/ai/image-provider';
import { getEventTemplate } from '@/lib/event-templates';
import { getCurrentUser } from '@/lib/auth/session';
import { query, queryOne } from '@/lib/db/client';
import { canCreateEvent } from '@/lib/entitlements';
import { getUserTier } from '@/lib/subscription';
import { decideStart, type OpenEvent } from '@/lib/event-builder/start-decision';
import { BETA_MODE } from '@/lib/constants';
import { parsePlanIntent } from '@/lib/upgrade-offers';

export const metadata: Metadata = {
  title: 'Create Event',
};

export default async function NewEventPage({ searchParams }: { searchParams: Promise<{ template?: string; workspace?: string; plan?: string | string[] }> }) {
  const { template: templateId, workspace, plan } = await searchParams;
  // Pricing and sign-up send hosts here with ?plan=event_pass: the builder offers that checkout once the event exists.
  const planIntent = BETA_MODE ? null : parsePlanIntent(plan);
  const template = getEventTemplate(templateId);
  const user = await getCurrentUser();
  // Only offer a team workspace the host can create events in (owner, admin or planner).
  const organization = user && workspace && /^[0-9a-f-]{36}$/i.test(workspace) ? await queryOne<{ id: string; name: string }>(
    `SELECT o.id, o.name FROM organization_members m JOIN organizations o ON o.id = m.organization_id
      WHERE m.organization_id = $1 AND m.user_id = $2 AND m.role IN ('owner', 'admin', 'planner') AND NOT o.is_personal`,
    [workspace, user.id],
  ) : null;

  // Same rule POST /api/events enforces: the user's events that are not archived.
  let openEvents: OpenEvent[] = [];
  let canCreate = true;
  let proAvailable = false;
  if (user) {
    openEvents = await query<OpenEvent>(
      "SELECT id, status, title FROM events WHERE user_id = $1 AND status <> 'archived' ORDER BY created_at DESC",
      [user.id],
    );
    const accountPlan = await getUserTier(user.id);
    canCreate = canCreateEvent(accountPlan, openEvents.length);
    proAvailable = !BETA_MODE && accountPlan === 'free';
  }
  const decision = decideStart(openEvents, canCreate);

  return (
    <div className="py-8">
      <div className="mx-auto max-w-6xl">
        <StartScreen aiChatEnabled={isAiChatConfigured()} aiCoverEnabled={isAiCoverConfigured()} decision={decision} template={template} organization={organization ?? undefined} proAvailable={proAvailable} planIntent={planIntent ?? undefined} />
      </div>
    </div>
  );
}
