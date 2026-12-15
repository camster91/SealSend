"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";

interface ConnectAssistantFormProps {
  clientName: string;
  redirectHost: string;
  accountEmail: string;
  params: Record<string, string>;
}

export function ConnectAssistantForm({ clientName, redirectHost, accountEmail, params }: ConnectAssistantFormProps) {
  const [busy, setBusy] = useState<"allow" | "deny" | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function answer(decision: "allow" | "deny") {
    setBusy(decision);
    setError(null);
    try {
      const response = await fetch("/api/oauth/authorize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...params, decision }),
      });
      const data = (await response.json().catch(() => null)) as { redirectTo?: string; error?: string } | null;
      if (!response.ok || !data?.redirectTo) throw new Error(data?.error || "Something went wrong. Please try again.");
      window.location.assign(data.redirectTo);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Something went wrong. Please try again.");
      setBusy(null);
    }
  }

  return (
    <div>
      <div className="mb-6 text-center">
        <h1 className="font-display text-3xl text-ink">Connect {clientName}?</h1>
        <p className="mt-3 text-sm text-neutral-600">
          {clientName} will be able to do anything you can do in SealSend as <strong className="text-ink">{accountEmail}</strong>:
          create and edit events, manage guests, read RSVPs and send invitations and messages.
        </p>
      </div>
      <ul className="mb-6 space-y-2 rounded-xl bg-neutral-50 p-4 text-sm text-neutral-700">
        <li>Check what it plans to send before you let it send invitations or messages.</li>
        <li>You can disconnect it any time in Settings → AI assistants.</li>
        <li>You&apos;ll go back to <span className="font-medium text-ink">{redirectHost}</span>.</li>
      </ul>
      {error && (
        <p role="alert" className="mb-4 text-sm text-error-700">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-3 sm:flex-row-reverse">
        <Button className="w-full" loading={busy === "allow"} disabled={busy !== null} onClick={() => answer("allow")}>
          Allow
        </Button>
        <Button className="w-full" variant="outline" loading={busy === "deny"} disabled={busy !== null} onClick={() => answer("deny")}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
