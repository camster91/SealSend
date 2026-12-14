"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Input } from "@/components/ui/Input";
import { Toggle } from "@/components/ui/Toggle";
import { useConfirm } from "@/components/ui/Feedback";
import { defaultInvitationCopy } from "@/lib/invitation-defaults";
import { getPublicationReadiness, type PublicationBlocker } from "@/lib/publication-readiness";
import { builderDataToPreviewEvent } from "@/lib/event-builder/mapping";
import { buildReadinessCandidate, createRsvpSaver, describePublishError, prepareRsvpFields, primaryAction, RSVP_SAVE_FAILED, saveThenAct, type RsvpSaver } from "@/lib/event-builder/review";
import { rsvpFieldRole } from "@/lib/rsvp-fields";
import { countUninvited, PUBLISH_AND_SEND_LABEL, publishAndSendConfirm, publishInviteNote, sendInvitesAfterPublish, type InviteSendResult } from "@/lib/publish-invites";
import { TEXT_LIMITS } from "@/lib/event-builder/field-checks";
import type { BuilderRsvpField } from "@/lib/event-builder/schema";
import type { ScreenContext } from "../BuilderShell";
import { PublishedCelebration } from "../PublishedCelebration";
import { EventPassOffer } from "@/components/features/UpgradeActions";
import { Field } from "./Field";

const BUTTON = "inline-flex min-h-11 items-center justify-center rounded-[10px] px-5 text-sm font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 disabled:opacity-60";
const CONTROL = "h-11 rounded-[10px]";
const SAVE_FAILED = "Something went wrong, so your changes were not saved. Please try again.";

export function ReviewScreen({ ctx }: { ctx: ScreenContext }) {
  const router = useRouter();
  const { data } = ctx;
  const ctxRef = useRef(ctx);
  useEffect(() => {
    ctxRef.current = ctx;
  });
  const [rsvpError, setRsvpError] = useState<string>();
  const saverRef = useRef<RsvpSaver | null>(null);
  useEffect(() => {
    const saver = createRsvpSaver({
      sleep: (ms) => new Promise<void>((r) => setTimeout(r, ms)),
      onError: setRsvpError,
      send: async (fields) => {
        const prepared = prepareRsvpFields(fields);
        if (prepared.problem) return prepared.problem;
        try {
          const id = await ctxRef.current.ensureDraft();
          const res = await fetch(`/api/events/${id}/rsvp-fields`, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(prepared.fields),
          });
          return res.ok ? undefined : RSVP_SAVE_FAILED;
        } catch {
          return RSVP_SAVE_FAILED;
        }
      },
    });
    saverRef.current = saver;
    // Leaving the screen sends any edit still waiting.
    return () => {
      void saver.flush();
      saverRef.current = null;
    };
  }, []);
  const [busy, setBusy] = useState<"publish" | "draft" | "save" | undefined>();
  const [serverBlockers, setServerBlockers] = useState<PublicationBlocker[]>([]);
  const [error, setError] = useState<string>();
  const [errorDetails, setErrorDetails] = useState<string[]>([]);
  const [live, setLive] = useState<{ id: string; slug: string; invites?: InviteSendResult }>();
  const confirm = useConfirm();
  // Guests waiting for an invite: Publish sends to them in the same step.
  const [uninvited, setUninvited] = useState(0);
  useEffect(() => {
    if (!ctx.eventId || ctx.published) return;
    let cancelled = false;
    fetch(`/api/events/${ctx.eventId}/guests`)
      .then((res) => (res.ok ? res.json() : []))
      .then((list: unknown) => {
        if (!cancelled) setUninvited(Array.isArray(list) ? countUninvited(list) : 0);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [ctx.eventId, ctx.published]);

  const action = primaryAction({ published: ctx.published });
  const readiness = getPublicationReadiness(buildReadinessCandidate(data));
  const blockers = readiness.blockers.length > 0 ? readiness.blockers : serverBlockers;
  const placeholders = defaultInvitationCopy(builderDataToPreviewEvent(data));

  const setField = (index: number, patch: Partial<BuilderRsvpField>) => {
    const next = data.rsvp_fields.map((f, i) => (i === index ? { ...f, ...patch } : f));
    ctx.update({ rsvp_fields: next });
    saverRef.current?.schedule(next);
  };

  const run = async (kind: "publish" | "draft" | "save", work: (id: string) => Promise<void>) => {
    setBusy(kind);
    setError(undefined);
    setErrorDetails([]);
    try {
      // Nothing is published and nobody is sent away until every change has saved.
      const problem = await saveThenAct({
        ensureDraft: ctx.ensureDraft,
        flush: ctx.flush,
        flushQuestions: () => saverRef.current?.flush() ?? Promise.resolve(RSVP_SAVE_FAILED),
        act: work,
      });
      if (problem) {
        setError(problem.message);
        setErrorDetails(problem.details);
      }
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : SAVE_FAILED);
    } finally {
      setBusy(undefined);
    }
  };

  const publish = async () => {
    const inviting = action.callsPublish && uninvited > 0;
    // Publishing sends the invites too, so the host first confirms these guests expect to hear from them.
    if (inviting && !(await confirm(publishAndSendConfirm(uninvited)))) return;
    await run("publish", async (id) => {
      if (!action.callsPublish) return;
      // Ask for "published" explicitly, so this can never unpublish a live event.
      const res = await fetch(`/api/events/${id}/publish`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ publish: true }),
      });
      const body: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        const failure = describePublishError(res.status, body);
        setServerBlockers(failure.blockers);
        if (failure.message) setError(failure.message);
        return;
      }
      const slug = (body as { slug?: string } | null)?.slug;
      if (!slug) throw new Error(SAVE_FAILED);
      // The guest list's own send route: same limits, and guests already invited are skipped.
      const sent = inviting ? await sendInvitesAfterPublish(id) : undefined;
      ctx.markPublished();
      // The send result shows on the "live" screen itself, not in a toast that goes away.
      setLive({ id, slug, invites: sent });
    });
  };

  const saveChanges = () => run("save", async (id) => router.push(`/events/${id}`));
  const saveDraft = () => run("draft", async (id) => router.push(`/events/${id}`));

  const passOffer = ctx.planIntent === "event_pass" ? (live?.id ?? ctx.eventId) : undefined;

  if (live) {
    return (
      <div className="space-y-6">
        <PublishedCelebration eventId={live.id} slug={live.slug} invites={live.invites} />
        {passOffer && <EventPassOffer eventId={passOffer} />}
      </div>
    );
  }

  return (
    <div className="space-y-8 font-sans">
      <div>
        <h1 className="font-display text-3xl text-ink">Ready to send?</h1>
        <p className="mt-2 text-base text-muted-foreground">Check what guests will see, then make your invite live.</p>
      </div>

      {passOffer && <EventPassOffer eventId={passOffer} />}

      <section aria-labelledby="review-copy" className="space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-5">
        <h2 id="review-copy" className="text-sm font-semibold text-ink">What your invitation says</h2>
        <Field id="review-headline" label="Headline" hint="Leave it blank to use the one shown.">
          {(aria) => (
            <Input {...aria} className={CONTROL} maxLength={TEXT_LIMITS.invitation_headline} value={data.invitation_headline} placeholder={placeholders.headline} onChange={(e) => ctx.update({ invitation_headline: e.target.value })} />
          )}
        </Field>
        <Field id="review-body" label="Message" hint="Leave it blank to use the one shown.">
          {(aria) => (
            <textarea
              {...aria}
              rows={4}
              maxLength={TEXT_LIMITS.invitation_body}
              value={data.invitation_body}
              placeholder={placeholders.body}
              onChange={(e) => ctx.update({ invitation_body: e.target.value })}
              className="w-full rounded-[10px] border border-input bg-white px-3 py-2 text-sm text-ink focus:border-ink focus:outline-none focus:ring-2 focus:ring-ink focus:ring-offset-2"
            />
          )}
        </Field>
      </section>

      <section aria-labelledby="review-questions" className="space-y-4 rounded-2xl border border-border bg-white p-4 sm:p-5">
        <h2 id="review-questions" className="text-sm font-semibold text-ink">Questions to ask guests</h2>
        {data.rsvp_fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Guests will be asked if they can come.</p>
        ) : (
          <ul className="space-y-4">
            {data.rsvp_fields.map((f, i) => {
              const isCustom = rsvpFieldRole(f) === "custom";
              return (
                <li key={`${f.field_name}-${i}`} className="space-y-2">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <Field id={`review-q-${i}`} label="Question">
                        {(aria) => <Input {...aria} className={CONTROL} value={f.field_label} onChange={(e) => setField(i, { field_label: e.target.value })} />}
                      </Field>
                    </div>
                    <Toggle
                      className="min-h-11"
                      checked={f.is_enabled}
                      disabled={f.field_type === "attendance"}
                      label={f.field_type === "attendance" ? "Always asked" : f.is_enabled ? "Asked" : "Not asked"}
                      onChange={(checked) => setField(i, { is_enabled: checked })}
                    />
                  </div>
                  {data.allow_plus_ones && isCustom && f.is_enabled && (
                    <label className="inline-flex min-h-9 cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                      <input
                        type="checkbox"
                        checked={Boolean(f.per_person)}
                        onChange={(e) => setField(i, { per_person: e.target.checked })}
                        className="h-4 w-4 rounded border-neutral-300 text-ink focus:ring-2 focus:ring-ink"
                      />
                      Ask separately for each additional guest (+1)
                    </label>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="review-must" className="space-y-3 rounded-2xl border border-border bg-white p-4 sm:p-5">
        <h2 id="review-must" className="text-sm font-semibold text-ink">Must-haves</h2>
        {blockers.length === 0 ? (
          <p className="text-sm text-ink">Everything you need is filled in.</p>
        ) : (
          <ul className="space-y-1">
            {blockers.map((b) => (
              <li key={b.field}>
                <button
                  type="button"
                  onClick={() => ctx.goTo("basics")}
                  className="min-h-11 text-left text-sm text-ink underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  {b.message}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {rsvpError && <p role="alert" className="text-sm font-medium text-wax">{rsvpError}</p>}
      {error && (
        <div role="alert" className="space-y-1 text-sm font-medium text-wax">
          <p>{error}</p>
          {errorDetails.length > 0 && (
            <ul className="list-disc space-y-1 pl-5">
              {errorDetails.map((detail) => <li key={detail}>{detail}</li>)}
            </ul>
          )}
        </div>
      )}

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        {action.kind === "publish" ? (
          <>
            <button type="button" disabled={busy !== undefined || !readiness.ready} onClick={() => void publish()} className={`${BUTTON} bg-ink text-white`}>
              {busy === "publish" ? (uninvited > 0 ? "Publishing and sending..." : "Publishing...") : uninvited > 0 ? PUBLISH_AND_SEND_LABEL : action.label}
            </button>
            <button type="button" disabled={busy !== undefined} onClick={() => void saveDraft()} className={`${BUTTON} border border-ink bg-white text-ink`}>
              {busy === "draft" ? "Saving..." : "Save as draft"}
            </button>
          </>
        ) : (
          <button type="button" disabled={busy !== undefined} onClick={() => void saveChanges()} className={`${BUTTON} bg-ink text-white`}>
            {busy === "save" ? "Saving..." : action.label}
          </button>
        )}
      </div>
      {action.kind === "publish" && uninvited > 0 && <p className="text-sm text-muted-foreground">{publishInviteNote(uninvited)}</p>}
    </div>
  );
}
