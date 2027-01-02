"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { useConfirm } from "@/components/ui/Feedback";

const CODE_KEY = "OPENAI_APPS_DOMAIN_CODE";
type Reviewer = { email: string; expiresAt: string } | null;

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (response.status === 404 || response.status === 401) throw new Error("This page isn't available for your account.");
  if (!response.ok) throw new Error(data.error ?? "That didn't work. Please try again.");
  return data;
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex items-center gap-2">
      <span className="w-20 shrink-0">{label}</span>
      <code className="flex-1 break-all rounded-lg bg-neutral-100 px-3 py-2 text-ink">{value}</code>
      <Button
        type="button"
        variant="outline"
        size="sm"
        aria-label={`Copy ${label.toLowerCase()}`}
        onClick={async () => {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </Button>
    </div>
  );
}

/** The platform owner's page for listing SealSend in Claude's and ChatGPT's app directories. */
export function AppDirectorySettings() {
  const confirm = useConfirm();
  const [reviewer, setReviewer] = useState<Reviewer>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [savedCode, setSavedCode] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "busy">("loading");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      request<{ reviewer: Reviewer }>("/api/account/app-directories"),
      request<{ fields: { key: string; preview: string | null }[] }>("/api/account/provider-settings"),
    ])
      .then(([directory, settings]) => {
        setReviewer(directory.reviewer);
        const saved = settings.fields.find((field) => field.key === CODE_KEY)?.preview ?? "";
        setCode(saved);
        setSavedCode(saved);
        setState("ready");
      })
      .catch((caught: Error) => setError(caught.message));
  }, []);

  async function run(action: () => Promise<void>) {
    setState("busy");
    setError(null);
    try {
      await action();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setState("ready");
    }
  }

  async function make() {
    if (reviewer && !(await confirm({ title: "Make a new password?", description: "The old password stops working and the sample events start over.", confirmLabel: "Make a new one" }))) return;
    await run(async () => {
      const made = await request<{ reviewer: Reviewer; password: string }>("/api/account/app-directories", { method: "POST" });
      setReviewer(made.reviewer);
      setPassword(made.password);
    });
  }

  async function turnOff() {
    if (!(await confirm({ title: "Turn it off?", description: "Reviewers can no longer sign in, and the sample events are deleted.", confirmLabel: "Turn off" }))) return;
    await run(async () => {
      await request("/api/account/app-directories", { method: "DELETE" });
      setReviewer(null);
      setPassword(null);
    });
  }

  const saveCode = () => run(async () => {
    const value = code.trim();
    await request("/api/account/provider-settings", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(value ? { values: { [CODE_KEY]: value } } : { clear: [CODE_KEY] }),
    });
    setSavedCode(value);
  });

  const busy = state === "busy";
  return (
    <div className="space-y-6">
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {state === "loading" && !error && <p className="text-sm text-gray-600">Loading…</p>}
      {state !== "loading" && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>Sample account for reviewers</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm text-gray-700">
              <p>Reviewers sign in to this to try SealSend. It has made-up events and can&apos;t see anyone else&apos;s.</p>
              {reviewer && <p>On until {new Date(reviewer.expiresAt).toLocaleDateString(undefined, { dateStyle: "long" })}.</p>}
              {reviewer && password && (
                <div className="space-y-2">
                  <CopyRow label="Email" value={reviewer.email} />
                  <CopyRow label="Password" value={password} />
                  <p className="font-medium text-ink">Copy the password now. It is shown only this once.</p>
                </div>
              )}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant={reviewer ? "outline" : "default"} disabled={busy} onClick={() => void make()}>
                  {reviewer ? "Make a new password" : "Make sample account"}
                </Button>
                {reviewer && <Button type="button" variant="ghost" disabled={busy} onClick={() => void turnOff()}>Turn off</Button>}
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>ChatGPT domain code</CardTitle>
            </CardHeader>
            <CardContent>
              <form className="space-y-3 text-sm text-gray-700" onSubmit={(event) => { event.preventDefault(); void saveCode(); }}>
                <Input id="chatgpt-domain-code" label="Code" autoComplete="off" spellCheck={false} value={code} onChange={(event) => setCode(event.target.value)} />
                <p>OpenAI shows this code when you submit SealSend. Paste it here and SealSend shows it to them.</p>
                <Button type="submit" variant="outline" disabled={busy || code.trim() === savedCode}>Save code</Button>
              </form>
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
