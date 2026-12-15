"use client";

import { useCallback, useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { useConfirm } from "@/components/ui/Feedback";

type Assistant = { id: string; clientName: string; connectedAt: string; lastUsedAt: string | null };

function formatDate(value: string | null): string {
  if (!value) return "Not used yet";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

export function AiAssistantSettings({ serverUrl }: { serverUrl: string }) {
  const confirm = useConfirm();
  const [assistants, setAssistants] = useState<Assistant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const load = useCallback(async () => {
    try {
      const response = await fetch("/api/oauth/connections");
      if (!response.ok) throw new Error();
      setAssistants(((await response.json()) as { assistants: Assistant[] }).assistants);
      setError(null);
    } catch {
      setError("Couldn't load your connected assistants.");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function copyUrl() {
    try {
      await navigator.clipboard.writeText(serverUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  }

  async function disconnect(assistant: Assistant) {
    const ok = await confirm({
      title: `Disconnect ${assistant.clientName}?`,
      description: "It stops working with your SealSend account right away. You can connect it again later.",
      confirmLabel: "Disconnect",
    });
    if (!ok) return;
    const response = await fetch(`/api/oauth/connections/${assistant.id}`, { method: "DELETE" });
    if (!response.ok) setError("Couldn't disconnect it. Please try again.");
    await load();
  }

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Connect</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm text-gray-700">
          <div>
            <p className="font-medium text-gray-900">Server URL</p>
            <div className="mt-1 flex flex-col gap-2 sm:flex-row">
              <code className="flex-1 break-all rounded-lg bg-neutral-100 px-3 py-2 text-ink">{serverUrl}</code>
              <Button variant="outline" onClick={copyUrl}>{copied ? "Copied" : "Copy"}</Button>
            </div>
          </div>
          <ul className="list-disc space-y-1 pl-5">
            <li><strong>Claude:</strong> Customize → Connectors → Add custom connector, then paste the URL.</li>
            <li><strong>ChatGPT:</strong> turn on Developer mode, then add a custom MCP server (Plugins → + → Add custom MCP server), paste the URL and choose OAuth.</li>
            <li><strong>Other AI apps:</strong> add it as a remote MCP server (Streamable HTTP with OAuth).</li>
          </ul>
          <p>You&apos;ll be asked to sign in to SealSend and allow access. No keys to copy.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Connected</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-gray-700">
          {error && <p role="alert" className="text-error-700">{error}</p>}
          {assistants === null && !error && <p>Loading…</p>}
          {assistants?.length === 0 && <p>No AI assistants are connected.</p>}
          {assistants?.map((assistant) => (
            <div key={assistant.id} className="flex flex-col gap-2 rounded-lg border border-border p-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="font-medium text-gray-900">{assistant.clientName}</p>
                <p className="text-xs text-gray-500">Connected {formatDate(assistant.connectedAt)} · Last used {formatDate(assistant.lastUsedAt)}</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => disconnect(assistant)}>Disconnect</Button>
            </div>
          ))}
        </CardContent>
      </Card>
    </>
  );
}
