"use client";

import { useEffect, useState, useCallback } from "react";
import { useParams } from "next/navigation";
import { GuestTable } from "@/components/guests/GuestTable";
import { UnmatchedReplies } from "@/components/guests/UnmatchedReplies";
import { replyCounts, replyGroup, type ReplyGroup } from "@/lib/reply-groups";
import { AddGuestModal } from "@/components/guests/AddGuestModal";
import { ImportCSVModal } from "@/components/guests/ImportCSVModal";
import { Button } from "@/components/ui/Button";
import { UserPlus, ArrowLeft, Mail, Loader2, Upload, Bell, Download } from "lucide-react";
import Link from "next/link";
import type { Guest } from "@/types/database";
import { isReminderTarget } from "@/lib/reminder-targets";
import { useConfirm } from "@/components/ui/Feedback";
import { TableSkeleton } from "@/components/ui/TableSkeleton";
import { CONTACT_CONFIRMATION_LABEL, isInviteRetryable } from "@/lib/publish-invites";
import { PublishEventButton } from "@/components/dashboard/PublishEventButton";

export default function GuestsPage() {
  const params = useParams();
  const eventId = params.eventId as string;
  const [guests, setGuests] = useState<Array<Guest & { reply_status?: string | null }>>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [csvModalOpen, setCsvModalOpen] = useState(false);
  const [editingGuest, setEditingGuest] = useState<Guest | null>(null);
  const [sending, setSending] = useState(false);
  const [sendingReminders, setSendingReminders] = useState(false);
  const [notice, setNotice] = useState<{ tone: "error" | "success"; message: string } | null>(null);
  const [filter, setFilter] = useState<ReplyGroup | "all">("all");
  // Invites only go out once the event is published, so a draft gets "Publish and send" instead.
  const [eventStatus, setEventStatus] = useState<string | null>(null);
  const confirm = useConfirm();
  const counts = replyCounts(guests.map((guest) => guest.reply_status));
  const shownGuests = filter === "all" ? guests : guests.filter((guest) => replyGroup(guest.reply_status) === filter);

  const fetchGuests = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch(`/api/events/${eventId}/guests?limit=500`);
      if (res.ok) {
        const data = await res.json();
        setGuests(Array.isArray(data) ? data : []);
      }
    } catch (err) {
      console.error("Failed to load guests:", err);
    } finally {
      setLoading(false);
    }
  }, [eventId]);

  const fetchEventStatus = useCallback(async () => {
    try {
      const res = await fetch(`/api/events/${eventId}`);
      if (res.ok) {
        const event: unknown = await res.json();
        const status = (event as { status?: unknown } | null)?.status;
        setEventStatus(typeof status === "string" ? status : null);
      }
    } catch {
      // Unknown status keeps the usual Send invites button.
    }
  }, [eventId]);

  useEffect(() => {
    fetchGuests();
    fetchEventStatus();
  }, [fetchGuests, fetchEventStatus]);

  function handleEdit(guest: Guest) {
    setEditingGuest(guest);
    setModalOpen(true);
  }

  function handleClose() {
    setModalOpen(false);
    setEditingGuest(null);
  }

  async function handleSendInvites() {
    setNotice(null);
    const pendingCount = guests.filter(
      (g) => (g.email || g.phone) && isInviteRetryable(g)
    ).length;

    if (pendingCount === 0) {
      setNotice({ tone: "error", message: "No guests with unsent invitations." });
      return;
    }

    if (!(await confirm({
      title: `Send invitations to ${pendingCount} guest${pendingCount !== 1 ? "s" : ""}?`,
      description: "Each guest who hasn't been invited yet gets their invitation now.",
      confirmLabel: "Send invitations",
      checkboxLabel: CONTACT_CONFIRMATION_LABEL,
      tone: "default",
    }))) {
      return;
    }

    setSending(true);
    try {
      const res = await fetch(`/api/events/${eventId}/send-invites`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactConfirmed: true }),
      });
      const data = await res.json();

      if (!res.ok) {
        setNotice({ tone: "error", message: data.error || "Failed to send invitations." });
      } else {
        const parts: string[] = [];
        if (data.sent > 0) parts.push(`${data.sent} email${data.sent !== 1 ? "s" : ""} sent`);
        if (data.failed > 0) parts.push(`${data.failed} email${data.failed !== 1 ? "s" : ""} failed`);
        if (data.sms_sent > 0) parts.push(`${data.sms_sent} SMS sent`);
        if (data.sms_failed > 0) parts.push(`${data.sms_failed} SMS failed`);
        setNotice({ tone: data.failed || data.sms_failed ? "error" : "success", message: parts.join(", ") || "No invitations to send." });
        fetchGuests();
      }
    } catch {
      setNotice({ tone: "error", message: "Failed to send invitations." });
    } finally {
      setSending(false);
    }
  }

  async function handleSendReminders() {
    setNotice(null);
    const reminderCount = guests.filter(
      (g) => (g.email || g.phone) && isReminderTarget(g, g.reply_status)
    ).length;

    if (reminderCount === 0) {
      setNotice({ tone: "error", message: "Everyone has already replied — no reminders needed." });
      return;
    }

    if (!(await confirm({
      title: `Send reminders to ${reminderCount} guest${reminderCount !== 1 ? "s" : ""}?`,
      description: "Guests who haven't replied yet get a reminder now.",
      confirmLabel: "Send reminders",
      checkboxLabel: CONTACT_CONFIRMATION_LABEL,
      tone: "default",
    }))) {
      return;
    }

    setSendingReminders(true);
    try {
      const res = await fetch(`/api/events/${eventId}/send-reminders`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contactConfirmed: true }),
      });
      const data = await res.json();

      if (!res.ok) {
        setNotice({ tone: "error", message: data.error || "Failed to send reminders." });
      } else {
        const parts: string[] = [];
        if (data.sent > 0) parts.push(`${data.sent} email${data.sent !== 1 ? "s" : ""} sent`);
        if (data.failed > 0) parts.push(`${data.failed} email${data.failed !== 1 ? "s" : ""} failed`);
        if (data.sms_sent > 0) parts.push(`${data.sms_sent} SMS sent`);
        if (data.sms_failed > 0) parts.push(`${data.sms_failed} SMS failed`);
        setNotice({ tone: data.failed || data.sms_failed ? "error" : "success", message: parts.join(", ") || "Everyone has already replied — no reminders needed." });
        fetchGuests();
      }
    } catch {
      setNotice({ tone: "error", message: "Failed to send reminders." });
    } finally {
      setSendingReminders(false);
    }
  }

  const unsentCount = guests.filter(
    (g) => (g.email || g.phone) && isInviteRetryable(g)
  ).length;
  const hasUnsent = unsentCount > 0;
  const isDraft = eventStatus === "draft";

  const hasRemindable = guests.some(
    (g) => (g.email || g.phone) && (g.invite_status === "sent" || g.invite_status === "accepted") && !g.reminder_sent_at
  );

  return (
    <div>
      <div className="mb-6">
        <Link
          href={`/events/${eventId}`}
          className="mb-2 inline-flex min-h-11 items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to event
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl text-ink">Who&apos;s coming</h1>
            <p className="text-sm text-muted-foreground">
              {guests.length} guest{guests.length !== 1 ? "s" : ""}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {hasRemindable && (
              <Button variant="outline" onClick={handleSendReminders} disabled={sendingReminders}>
                {sendingReminders ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Bell className="mr-2 h-4 w-4" />
                )}
                Send reminders
              </Button>
            )}
            <Button variant="outline" onClick={() => setCsvModalOpen(true)}>
              <Upload className="mr-2 h-4 w-4" />
              Import CSV
            </Button>
            {/* Only useful once there is a list to print. */}
            {guests.length > 0 && (
              <a
                href={`/api/events/${eventId}/guests?format=check-in-csv`}
                download
                className="inline-flex min-h-10 items-center justify-center rounded-lg border border-gray-200 bg-white px-4 py-2 text-sm font-medium text-gray-700 hover:bg-gray-50"
              >
                <Download className="mr-2 h-4 w-4" />
                Download check-in fallback
              </a>
            )}
            {/* One filled button: sending is the next step once guests are waiting, otherwise adding one. */}
            <Button variant={hasUnsent ? "outline" : "default"} onClick={() => setModalOpen(true)}>
              <UserPlus className="mr-2 h-4 w-4" />
              Add guest
            </Button>
            {hasUnsent && isDraft && (
              <PublishEventButton
                eventId={eventId}
                isPublished={false}
                inviteCount={unsentCount}
                onDone={() => {
                  fetchEventStatus();
                  fetchGuests();
                }}
              />
            )}
            {hasUnsent && !isDraft && (
              <Button onClick={handleSendInvites} disabled={sending}>
                {sending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="mr-2 h-4 w-4" />
                )}
                Send invites
              </Button>
            )}
          </div>
        </div>
      </div>

      {notice && (
        <div
          role={notice.tone === "error" ? "alert" : "status"}
          className={`mb-5 rounded-xl border p-4 text-sm ${notice.tone === "error" ? "border-red-200 bg-red-50 text-red-800" : "border-green-200 bg-green-50 text-green-800"}`}
        >
          {notice.message}
        </div>
      )}

      <UnmatchedReplies eventId={eventId} onChange={fetchGuests} />

      <div role="group" aria-label="Show guests" className="mb-4 flex flex-wrap gap-2">
        {([["all", "Everyone"], ["yes", "Yes"], ["no", "No"], ["maybe", "Maybe"], ["waiting", "Waiting"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
            className={`inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 ${filter === value ? "border-ink bg-ink text-white" : "border-input bg-white text-ink"}`}
          >
            {label} <span className="tabular-nums">{counts[value]}</span>
          </button>
        ))}
      </div>

      {loading ? (
        <TableSkeleton label="Loading guests" columns={4} />
      ) : (
        <GuestTable
          guests={shownGuests}
          emptyMessage={guests.length > 0 ? "No one here yet" : undefined}
          eventId={eventId}
          onEdit={handleEdit}
          onRefresh={fetchGuests}
        />
      )}

      <AddGuestModal
        open={modalOpen}
        onClose={handleClose}
        eventId={eventId}
        guest={editingGuest}
        onSuccess={fetchGuests}
      />

      <ImportCSVModal
        open={csvModalOpen}
        onClose={() => setCsvModalOpen(false)}
        eventId={eventId}
        onSuccess={fetchGuests}
      />
    </div>
  );
}
