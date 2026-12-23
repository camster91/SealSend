"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Select } from "@/components/ui/Select";
import { Button } from "@/components/ui/Button";
import { paymentsStatus, type Payments } from "@/lib/payments-status";

type Field = {
  key: string;
  label: string;
  provider: "mailgun" | "twilio" | "stripe" | "openai" | "chatgpt";
  secret: boolean;
  hint: string | null;
  /** SealSend fills this in, so it stays out of the way until the service is connected. */
  later: boolean;
  saved: boolean;
  preview: string | null;
  source: "admin" | "cloudflare" | null;
  updatedAt: string | null;
};
type SettingsResponse = { fields: Field[]; emailReady: boolean; smsReady: boolean; aiReady: boolean; payments: Payments; warning?: string };
type Message = { type: "success" | "error"; text: string } | null;
/** The key belongs to more than one domain or phone number, so the owner picks one. */
type Choice = { key: string; options: string[] } | null;

function emailStatus(data: SettingsResponse) {
  return data.emailReady ? { on: true, text: "On: SealSend can send with this key." } : { on: false, text: "Off: paste your Mailgun key and SealSend sets up the rest." };
}

function smsStatus(data: SettingsResponse) {
  return data.smsReady ? { on: true, text: "On: SealSend can send with these keys." } : { on: false, text: "Off: paste these two from Twilio and SealSend finds your number." };
}

function aiStatus(data: SettingsResponse) {
  return data.aiReady ? { on: true, text: "On: SealSend can help write invitations and messages." } : { on: false, text: "Off: paste your OpenAI key to turn on writing help." };
}

const GROUPS = [
  { provider: "mailgun" as const, title: "Email (Mailgun)", status: emailStatus },
  { provider: "twilio" as const, title: "Text messages (Twilio)", status: smsStatus },
  { provider: "stripe" as const, title: "Payments (Stripe)", status: (data: SettingsResponse) => paymentsStatus(data.payments) },
  { provider: "openai" as const, title: "Writing help (OpenAI)", status: aiStatus },
];

function statusLine(field: Field): string {
  if (field.source === "admin") return `Saved: ${field.preview}`;
  if (field.source === "cloudflare") return "Set as a Cloudflare secret";
  return "Not set";
}

export function ProviderSettings() {
  const [data, setData] = useState<SettingsResponse | null>(null);
  const [hidden, setHidden] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [messages, setMessages] = useState<Record<string, Message>>({});
  const [choices, setChoices] = useState<Record<string, Choice>>({});

  useEffect(() => {
    fetch("/api/account/provider-settings", { cache: "no-store" })
      .then(async (res) => {
        if (res.status === 404 || res.status === 401 || res.status === 403) setHidden(true);
        else if (res.ok) setData(await res.json());
        else setMessages({ page: { type: "error", text: ((await res.json().catch(() => ({}))) as { error?: string }).error ?? "Settings couldn't load." } });
      })
      .catch(() => setMessages({ page: { type: "error", text: "Settings couldn't load." } }));
  }, []);

  async function save(provider: string, body: { values?: Record<string, string>; clear?: string[] }) {
    setBusy(provider);
    setMessages((current) => ({ ...current, [provider]: null }));
    try {
      const res = await fetch("/api/account/provider-settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const result = await res.json().catch(() => ({}));
      if (!res.ok) {
        const choice = (result.choose ?? null) as Choice;
        setChoices((current) => ({ ...current, [provider]: choice }));
        if (choice) setDrafts((current) => ({ ...current, [choice.key]: choice.options[0] }));
        setMessages((current) => ({ ...current, [provider]: { type: choice ? "success" : "error", text: result.error ?? "Those settings couldn't be saved." } }));
        return;
      }
      setChoices((current) => ({ ...current, [provider]: null }));
      setData(result as SettingsResponse);
      setDrafts((current) => Object.fromEntries(Object.entries(current).filter(([key]) => !(result as SettingsResponse).fields.some((field) => field.key === key && field.provider === provider))));
      setMessages((current) => ({ ...current, [provider]: { type: "success", text: body.clear ? "Removed." : result.warning ?? "Saved." } }));
    } finally {
      setBusy(null);
    }
  }

  async function sendTest() {
    setBusy("test");
    setMessages((current) => ({ ...current, mailgun: null }));
    try {
      const res = await fetch("/api/account/provider-settings/test", { method: "POST" });
      const result = await res.json().catch(() => ({}));
      setMessages((current) => ({
        ...current,
        mailgun: res.ok ? { type: "success", text: `Test email sent to ${result.sentTo}.` } : { type: "error", text: result.error ?? "The test email didn't send." },
      }));
    } finally {
      setBusy(null);
    }
  }

  if (hidden) return <p className="text-sm text-gray-600">This page isn't available for your account.</p>;
  if (messages.page) return <p role="alert" className="text-sm text-red-700">{messages.page.text}</p>;
  if (!data) return <p className="text-sm text-gray-600">Loading…</p>;

  return (
    <div className="space-y-6">
      {GROUPS.map((group) => {
        const fields = data.fields.filter((field) => field.provider === group.provider);
        const savedKeys = fields.filter((field) => field.source === "admin").map((field) => field.key);
        const values = Object.fromEntries(fields.map((field) => [field.key, drafts[field.key] ?? ""]));
        const message = messages[group.provider];
        const status = group.status(data);
        const choice = choices[group.provider];
        const connected = fields.some((field) => field.source);
        const shown = fields.filter((field) => !field.later || connected || field.key === choice?.key);
        return (
          <Card key={group.provider}>
            <CardHeader>
              <CardTitle>{group.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <p className={status.on ? "text-green-700" : "text-gray-600"}>{status.text}</p>
              <form
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  void save(group.provider, { values });
                }}
              >
                {shown.map((field) => field.key === choice?.key ? (
                  <Select
                    key={field.key}
                    id={`provider-${field.key}`}
                    label={field.label}
                    options={choice.options.map((option) => ({ value: option, label: option }))}
                    value={drafts[field.key] ?? choice.options[0]}
                    onChange={(event) => setDrafts((current) => ({ ...current, [field.key]: event.target.value }))}
                  />
                ) : (
                  <div key={field.key} className="space-y-1">
                    <Input
                      id={`provider-${field.key}`}
                      label={field.label}
                      type={field.secret ? "password" : "text"}
                      autoComplete="off"
                      spellCheck={false}
                      placeholder={field.saved ? "Leave blank to keep the saved value" : ""}
                      value={drafts[field.key] ?? ""}
                      onChange={(event) => setDrafts((current) => ({ ...current, [field.key]: event.target.value }))}
                    />
                    <p className="text-xs text-gray-500">
                      {statusLine(field)}
                      {field.hint ? ` · ${field.hint}` : ""}
                    </p>
                  </div>
                ))}
                {message && (
                  <p role={message.type === "error" ? "alert" : "status"} className={message.type === "error" ? "text-red-700" : "text-green-700"}>
                    {message.text}
                  </p>
                )}
                <div className="flex flex-wrap gap-2">
                  <Button type="submit" loading={busy === group.provider} disabled={busy !== null}>Save</Button>
                  {group.provider === "mailgun" && data.emailReady && (
                    <Button type="button" variant="outline" loading={busy === "test"} disabled={busy !== null} onClick={() => void sendTest()}>
                      Send me a test email
                    </Button>
                  )}
                  {savedKeys.length > 0 && (
                    <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => void save(group.provider, { clear: savedKeys })}>
                      Disconnect
                    </Button>
                  )}
                </div>
              </form>
            </CardContent>
          </Card>
        );
      })}
      <p className="text-xs text-gray-500">
        Keys are stored encrypted and only shown here as their last four characters. Changes reach every server within about 30 seconds.
      </p>
    </div>
  );
}

/** A Settings card that only shows for the platform owner. */
export function ProviderSettingsLink({ children }: { children: (ready: { email: boolean; sms: boolean; payments: boolean }) => React.ReactNode }) {
  const [state, setState] = useState<{ email: boolean; sms: boolean; payments: boolean } | null>(null);
  useEffect(() => {
    fetch("/api/account/provider-settings", { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as SettingsResponse;
        setState({ email: body.emailReady, sms: body.smsReady, payments: Boolean(body.payments?.keysSet) });
      })
      .catch(() => undefined);
  }, []);
  return state ? <>{children(state)}</> : null;
}
