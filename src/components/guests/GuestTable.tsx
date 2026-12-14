"use client";

import { useState, useMemo } from "react";
import { DataTable, type Column } from "@/components/ui/DataTable";
import { Badge } from "@/components/ui/Badge";
import { Trash2, Edit2 } from "lucide-react";
import type { Guest, InviteStatus } from "@/types/database";
import { useConfirm, useToast } from "@/components/ui/Feedback";
import { replyGroup } from "@/lib/reply-groups";
import { isInviteRetryable } from "@/lib/publish-invites";

const REPLY_BADGE = {
  yes: { label: "Yes", variant: "success" },
  no: { label: "No", variant: "destructive" },
  maybe: { label: "Maybe", variant: "secondary" },
  waiting: { label: "Waiting", variant: "secondary" },
} as const;

const inviteBadge: Record<InviteStatus, { label: string; variant: "secondary" | "success" | "destructive" }> = {
  not_sent: { label: "Not Sent", variant: "secondary" },
  pending: { label: "Sending", variant: "secondary" },
  sent: { label: "Sent", variant: "success" },
  // The guest opened their invite link; to the host it is still a sent invite.
  accepted: { label: "Sent", variant: "success" },
  failed: { label: "Failed", variant: "destructive" },
};

interface GuestTableProps {
  guests: Array<Guest & { reply_status?: string | null }>;
  emptyMessage?: string;
  eventId: string;
  onEdit: (guest: Guest) => void;
  onRefresh: () => void;
}

export function GuestTable({ guests, emptyMessage = "No guests added yet", eventId, onEdit, onRefresh }: GuestTableProps) {
  const [deleting, setDeleting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const confirm = useConfirm();
  const toast = useToast();

  async function handleDelete(guestId: string) {
    if (!(await confirm({ title: "Remove this guest?", description: "They'll be taken off the guest list and their invitation link will stop working.", confirmLabel: "Remove guest" }))) return;
    setDeleting(guestId);
    setError(null);
    try {
      const res = await fetch(`/api/events/${eventId}/guests/${guestId}`, {
        method: "DELETE",
      });
      if (!res.ok) {
        setError("Failed to delete guest. Please try again.");
        return;
      }
      toast("Guest removed.");
      onRefresh();
    } catch {
      setError("Network error. Check your connection and try again.");
    } finally {
      setDeleting(null);
    }
  }

  const columns: Column<Guest & Record<string, unknown>>[] = useMemo(
    () => [
      { key: "name", header: "Name", sortable: true },
      {
        key: "reply_status",
        header: "Reply",
        sortable: true,
        render: (item) => {
          const badge = REPLY_BADGE[replyGroup(item.reply_status as string | null)];
          return <Badge variant={badge.variant}>{badge.label}</Badge>;
        },
      },
      {
        key: "email",
        header: "Email",
        sortable: true,
        render: (item) => (
          <span className="text-muted-foreground">{item.email || "\u2014"}</span>
        ),
      },
      {
        key: "phone",
        header: "Phone",
        render: (item) => (
          <span className="text-muted-foreground">{item.phone || "\u2014"}</span>
        ),
      },
      {
        key: "invite_status",
        header: "Invite",
        render: (item) => {
          const guest = item as Guest;
          if (!guest.email && !guest.phone) return <span className="text-muted-foreground">—</span>;
          // A send that died part-way leaves 'pending'; once it's stale it can be sent again.
          const status = guest.invite_status === "pending" && isInviteRetryable(guest) ? "failed" : guest.invite_status;
          const badge = inviteBadge[status] || inviteBadge.not_sent;
          return <Badge variant={badge.variant}>{badge.label}</Badge>;
        },
      },
      {
        key: "actions",
        header: "",
        className: "w-24",
        render: (item) => (
          <div className="flex items-center gap-1">
            <button
              onClick={(e) => {
                e.stopPropagation();
                onEdit(item as Guest);
              }}
              aria-label={`Edit ${item.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg any-pointer-coarse:h-11 any-pointer-coarse:w-11 hover:bg-neutral-100"
            >
              <Edit2 className="h-4 w-4 text-muted-foreground" aria-hidden />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                handleDelete(item.id);
              }}
              disabled={deleting === item.id}
              aria-label={`Delete ${item.name}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg any-pointer-coarse:h-11 any-pointer-coarse:w-11 hover:bg-error-50"
            >
              <Trash2 className="h-4 w-4 text-error-600" aria-hidden />
            </button>
          </div>
        ),
      },
    ],
    // handleDelete closes over deleting/eventId; recreate when those change
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [deleting, eventId, onEdit]
  );

  return (
    <div className="space-y-2">
      {error && (
        <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      )}
      <DataTable
        columns={columns}
        data={guests as (Guest & Record<string, unknown>)[]}
        keyExtractor={(item) => item.id}
        emptyMessage={emptyMessage}
      />
    </div>
  );
}
