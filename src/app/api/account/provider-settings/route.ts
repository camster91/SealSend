import { NextResponse } from "next/server";
import { batch, query } from "@/lib/db/client";
import { isEmailConfigured } from "@/lib/email";
import { isTwilioConfigured } from "@/lib/twilio";
import { requirePlatformOwner } from "@/lib/platform-owner";
import { isStripeKeyAllowed } from "@/lib/billing";
import { BETA_MODE } from "@/lib/constants";
import type { Payments } from "@/lib/payments-status";
import { ProviderSetupError, findMissingSettings, removeStripeWebhook, setUpProviders } from "@/lib/provider-setup";
import { isAiChatConfigured } from "@/lib/ai/provider";
import {
  PROVIDER_SETTING_FIELDS,
  applyProviderSettings,
  checkTypedSettings,
  decryptRows,
  encryptSetting,
  planSettingsUpdate,
  previewSetting,
  settingSource,
  type SettingRow,
  type SettingsMap,
} from "@/lib/provider-settings";

async function loadSaved(secret: string): Promise<{ values: SettingsMap; updatedAt: Record<string, string> }> {
  const rows = await query<SettingRow & { updated_at: string }>("SELECT key, value_encrypted, updated_at FROM platform_settings");
  const updatedAt = Object.fromEntries(rows.map((row) => [row.key, row.updated_at]));
  return { values: await decryptRows(rows, secret), updatedAt };
}

function describe(values: SettingsMap, updatedAt: Record<string, string>) {
  return {
    fields: PROVIDER_SETTING_FIELDS.filter((field) => !field.automatic).map((field) => ({
      key: field.key,
      label: field.label,
      provider: field.provider,
      secret: field.secret,
      hint: field.hint ?? null,
      later: field.later ?? false,
      saved: !!values[field.key],
      preview: values[field.key] ? previewSetting(values[field.key], field.secret) : null,
      source: settingSource(field.key),
      updatedAt: updatedAt[field.key] ?? null,
    })),
    emailReady: isEmailConfigured(),
    smsReady: isTwilioConfigured(),
    aiReady: isAiChatConfigured(),
    payments: paymentsStatus(),
  };
}

/** What the Stripe keys in force mean today. Nobody is charged while BETA_MODE is on. */
function paymentsStatus(): Payments {
  const key = process.env.STRIPE_SECRET_KEY ?? "";
  const keysSet = Boolean(key && process.env.STRIPE_WEBHOOK_SECRET);
  return {
    keysSet,
    mode: key.startsWith("sk_live_") ? "live" : key.startsWith("sk_test_") ? "test" : null,
    // A live key is ignored while PAYMENTS_TEST_ONLY is "true" (src/lib/billing.ts).
    keyUsable: keysSet && isStripeKeyAllowed(),
    beta: BETA_MODE,
  };
}

function sessionSecret(): string | null {
  return process.env.SESSION_SECRET || null;
}

export async function GET() {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;
  const secret = sessionSecret();
  if (!secret) return NextResponse.json({ error: "SESSION_SECRET is not set, so keys can't be stored." }, { status: 503 });

  const { values, updatedAt } = await loadSaved(secret);
  applyProviderSettings(values);
  return NextResponse.json(describe(values, updatedAt), { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const auth = await requirePlatformOwner();
  if (auth.error) return auth.error;
  const secret = sessionSecret();
  if (!secret) return NextResponse.json({ error: "SESSION_SECRET is not set, so keys can't be stored." }, { status: 503 });

  const body = (await request.json().catch(() => null)) as { values?: unknown; clear?: unknown } | null;
  const values = body?.values && typeof body.values === "object" ? (body.values as Record<string, unknown>) : {};
  const clear = Array.isArray(body?.clear) ? body.clear : [];

  const current = await loadSaved(secret);
  const siteUrl = (process.env.NEXT_PUBLIC_SITE_URL || "https://sealsend.app").replace(/\/$/, "");
  let plan;
  let warning: string | undefined;
  try {
    const typed = checkTypedSettings(values);
    plan = planSettingsUpdate(current.values, { ...typed, ...(await findMissingSettings(typed, current.values)) }, clear);
    const made = await setUpProviders(plan, { siteUrl });
    warning = made.warning;
    Object.assign(plan.upserts, made.values);
    Object.assign(plan.next, made.values);
  } catch (error) {
    // More than one domain or phone number: the page asks the owner to pick.
    if (error instanceof ProviderSetupError && error.choose) {
      return NextResponse.json({ error: error.message, choose: error.choose }, { status: 409 });
    }
    return NextResponse.json({ error: error instanceof Error ? error.message : "Those settings can't be saved." }, { status: 400 });
  }

  const now = new Date().toISOString();
  const statements = [
    ...(await Promise.all(
      Object.entries(plan.upserts).map(async ([key, value]) => ({
        text: `INSERT INTO platform_settings (key, value_encrypted, updated_by, updated_at) VALUES ($1, $2, $3, $4)
               ON CONFLICT (key) DO UPDATE SET value_encrypted = excluded.value_encrypted, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
        params: [key, await encryptSetting(value, secret), auth.user.id, now],
      })),
    )),
    ...plan.deletes.map((key) => ({ text: "DELETE FROM platform_settings WHERE key = $1", params: [key] })),
  ];
  try {
    if (statements.length > 0) await batch(statements);
  } catch (error) {
    if (plan.upserts.STRIPE_WEBHOOK_ID) await removeStripeWebhook(plan.next);
    throw error;
  }
  if (current.values.STRIPE_WEBHOOK_ID !== plan.next.STRIPE_WEBHOOK_ID) await removeStripeWebhook(current.values);

  // Key names only, never values.
  console.info("[provider-settings] updated", { saved: Object.keys(plan.upserts), cleared: plan.deletes });

  // This isolate uses the new keys at once; others pick them up within 30 seconds.
  applyProviderSettings(plan.next);
  const updatedAt = { ...current.updatedAt, ...Object.fromEntries(Object.keys(plan.upserts).map((key) => [key, now])) };
  return NextResponse.json({ ...describe(plan.next, updatedAt), warning });
}
