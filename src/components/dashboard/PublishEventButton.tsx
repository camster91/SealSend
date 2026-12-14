'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useConfirm, useToast } from '@/components/ui/Feedback';
import { PUBLISH_AND_SEND_LABEL, publishAndSendConfirm, publishInviteNote, sendInvitesAfterPublish } from '@/lib/publish-invites';

type PublishBlocker = { field: string; message: string };

/**
 * `inviteCount`: guests not invited yet. Publishing a draft sends to them in the same step.
 * `onDone`: for client pages that load their own data; server pages refresh either way.
 */
export function PublishEventButton({ eventId, isPublished, inviteCount = 0, onDone }: {
  eventId: string;
  isPublished: boolean;
  inviteCount?: number;
  onDone?: () => void;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const toast = useToast();
  const inviting = !isPublished && inviteCount > 0;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blockers, setBlockers] = useState<PublishBlocker[]>([]);

  async function togglePublication() {
    // Publishing sends the invites too, so the host first confirms these guests expect to hear from them.
    if (inviting && !(await confirm(publishAndSendConfirm(inviteCount)))) return;
    if (isPublished && !(await confirm({
      title: 'Unpublish this event?',
      description: "Guests' links will stop working until you publish again.",
      confirmLabel: 'Unpublish',
      tone: 'danger',
    }))) return;
    setBusy(true);
    setError(null);
    setBlockers([]);
    try {
      // Ask for the state this button shows, so a stale tab can't flip a live event back to draft.
      const response = await fetch(`/api/events/${eventId}/publish`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ publish: !isPublished }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        setError(data.error || `The event could not be ${isPublished ? 'unpublished' : 'published'}.`);
        setBlockers(Array.isArray(data.blockers) ? data.blockers : []);
        return;
      }
      // The guest list's own send route: same limits, and guests already invited are skipped.
      if (inviting) {
        const sent = await sendInvitesAfterPublish(eventId);
        toast(sent.message, sent.tone);
      }
      router.refresh();
      onDone?.();
    } catch {
      setError('The publication request could not be completed. Please try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => void togglePublication()}
        disabled={busy}
        aria-busy={busy}
        className={`inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60 ${
          isPublished
            ? 'border border-input bg-white text-ink hover:bg-neutral-50'
            : 'bg-wax text-white hover:bg-wax-dark'
        }`}
      >
        {busy ? 'Updating…' : isPublished ? 'Unpublish' : inviting ? PUBLISH_AND_SEND_LABEL : 'Publish event'}
      </button>
      {inviting && <p className="text-sm text-neutral-600">{publishInviteNote(inviteCount)}</p>}

      {error && (
        <div role="alert" className="rounded-2xl border border-warning-500/50 bg-warning-50 p-4 text-sm text-neutral-800">
          <p className="font-semibold">{error}</p>
          {blockers.length > 0 && (
            <ul className="mt-2 list-disc space-y-1 pl-5">
              {blockers.map((blocker) => <li key={blocker.field}>{blocker.message}</li>)}
            </ul>
          )}
          {!isPublished && (
            <Link href={`/events/${eventId}/edit`} className="mt-3 inline-flex min-h-11 items-center font-semibold text-ink underline underline-offset-4">
              Review event details
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
