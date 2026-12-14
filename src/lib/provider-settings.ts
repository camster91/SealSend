/**
 * Email (Mailgun), SMS (Twilio) and payment (Stripe) keys that the platform
 * owner enters on Settings > Email, SMS and payments, instead of as Cloudflare
 * secrets.
 *
 * Values are stored encrypted (AES-GCM, key derived from SESSION_SECRET) in the
 * platform_settings table. The Worker loads them into process.env before each
 * request (at most every 30 seconds per isolate), so mailgun.ts, email.ts and
 * twilio.ts and stripe.ts keep reading process.env as before. A value saved here wins over a
 * Cloudflare secret of the same name; clearing it falls back to that secret.
 *
 * This module is imported by worker/index.ts, so it must not use "@/" imports.
 */

export type ProviderName = "mailgun" | "twilio" | "stripe";

export interface ProviderSettingField {
  key: string;
  label: string;
  provider: ProviderName;
  /** Secret values are never sent back to the browser in full. */
  secret: boolean;
  hint?: string;
}

export const PROVIDER_SETTING_FIELDS: readonly ProviderSettingField[] = [
  { key: "MAILGUN_API_KEY", label: "Mailgun API key", provider: "mailgun", secret: true, hint: "Mailgun > API Security > Sending or private API key." },
  { key: "MAILGUN_DOMAIN", label: "Mailgun sending domain", provider: "mailgun", secret: false, hint: "For example sealsend.app or mg.sealsend.app." },
  { key: "FROM_EMAIL", label: "From address", provider: "mailgun", secret: false, hint: "For example SealSend <hello@sealsend.app>." },
  { key: "TWILIO_ACCOUNT_SID", label: "Twilio Account SID", provider: "twilio", secret: false, hint: "Starts with AC." },
  { key: "TWILIO_AUTH_TOKEN", label: "Twilio Auth Token", provider: "twilio", secret: true },
  { key: "TWILIO_FROM_NUMBER", label: "Twilio phone number", provider: "twilio", secret: false, hint: "In +1 format, for example +14165550123. Or use a Messaging Service SID." },
  { key: "TWILIO_MESSAGING_SERVICE_SID", label: "Twilio Messaging Service SID", provider: "twilio", secret: false, hint: "Optional. Starts with MG." },
  { key: "STRIPE_SECRET_KEY", label: "Stripe secret key", provider: "stripe", secret: true, hint: "Stripe > Developers > API keys. Starts with sk_test_ or sk_live_." },
  { key: "STRIPE_WEBHOOK_SECRET", label: "Stripe webhook signing secret", provider: "stripe", secret: true, hint: "Starts with whsec_. From the webhook for https://sealsend.app/api/webhooks/stripe." },
  { key: "STRIPE_PRO_YEARLY_PRICE_ID", label: "SealSend Pro yearly price ID", provider: "stripe", secret: false, hint: "Starts with price_. The $124.99 USD yearly price. Needed only to sell Pro." },
];

export const PROVIDER_SETTING_KEYS: readonly string[] = PROVIDER_SETTING_FIELDS.map((field) => field.key);
const KEY_SET = new Set(PROVIDER_SETTING_KEYS);

export function isProviderSettingKey(key: string): boolean {
  return KEY_SET.has(key);
}

// ---------------------------------------------------------------------------
// Encryption

const encoder = new TextEncoder();
const decoder = new TextDecoder();
const keyCache = new Map<string, Promise<CryptoKey>>();

function toBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function deriveKey(secret: string): Promise<CryptoKey> {
  let key = keyCache.get(secret);
  if (!key) {
    key = crypto.subtle
      .importKey("raw", encoder.encode(secret), "HKDF", false, ["deriveKey"])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: encoder.encode("sealsend/platform-settings"), info: encoder.encode("provider-keys/v1") },
          base,
          { name: "AES-GCM", length: 256 },
          false,
          ["encrypt", "decrypt"],
        ),
      );
    keyCache.set(secret, key);
  }
  return key;
}

export async function encryptSetting(value: string, secret: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(secret);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, encoder.encode(value)));
  return `v1.${toBase64(iv)}.${toBase64(ciphertext)}`;
}

export async function decryptSetting(payload: string, secret: string): Promise<string> {
  const [version, iv, ciphertext] = payload.split(".");
  if (version !== "v1" || !iv || !ciphertext) throw new Error("Unknown setting format");
  const key = await deriveKey(secret);
  const plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(ciphertext));
  return decoder.decode(plain);
}

/** What the settings page may show for a saved value. */
export function previewSetting(value: string, secret: boolean): string {
  if (!secret) return value;
  return value.length > 8 ? `•••• ${value.slice(-4)}` : "••••";
}

// ---------------------------------------------------------------------------
// Validation

export type SettingsMap = Record<string, string>;

export interface SettingsPlan {
  upserts: SettingsMap;
  deletes: string[];
  /** The values in force after the change, saved ones only. */
  next: SettingsMap;
}

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;
const DOMAIN = /^(?=.{1,253}$)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/i;

function checkFormat(key: string, value: string): string | null {
  switch (key) {
    case "FROM_EMAIL": {
      const match = value.match(/<([^<>]+)>\s*$/);
      return EMAIL.test(match ? match[1] : value) ? null : "The from address must be an email, like SealSend <hello@sealsend.app>.";
    }
    case "MAILGUN_DOMAIN":
      return DOMAIN.test(value) ? null : "The Mailgun domain must look like mg.example.com.";
    case "TWILIO_ACCOUNT_SID":
      return /^AC[0-9a-f]{32}$/i.test(value) ? null : "The Twilio Account SID starts with AC and has 34 characters.";
    case "TWILIO_MESSAGING_SERVICE_SID":
      return /^MG[0-9a-f]{32}$/i.test(value) ? null : "The Messaging Service SID starts with MG and has 34 characters.";
    case "TWILIO_FROM_NUMBER":
      return /^\+[1-9]\d{6,14}$/.test(value) ? null : "The Twilio phone number must be in +1 format, like +14165550123.";
    case "STRIPE_SECRET_KEY":
      return /^sk_(test|live)_[A-Za-z0-9]+$/.test(value) ? null : "The Stripe secret key starts with sk_test_ or sk_live_.";
    case "STRIPE_WEBHOOK_SECRET":
      return /^whsec_[A-Za-z0-9]+$/.test(value) ? null : "The webhook signing secret starts with whsec_.";
    case "STRIPE_PRO_YEARLY_PRICE_ID":
      return /^price_[A-Za-z0-9]+$/.test(value) ? null : "The price ID starts with price_.";
    default:
      return null;
  }
}

function groupError(provider: ProviderName, next: SettingsMap): string | null {
  const has = (key: string) => !!next[key];
  if (provider === "mailgun") {
    const keys = ["MAILGUN_API_KEY", "MAILGUN_DOMAIN", "FROM_EMAIL"];
    const count = keys.filter(has).length;
    // A from address alone would switch email to the Cloudflare binding, so Mailgun is all or nothing.
    return count === 0 || count === keys.length ? null : "Mailgun needs all three: API key, sending domain and from address.";
  }
  if (provider === "stripe") {
    // Without the webhook secret a payment would go through but never unlock anything.
    const any = PROVIDER_SETTING_FIELDS.some((field) => field.provider === "stripe" && has(field.key));
    if (!any) return null;
    return has("STRIPE_SECRET_KEY") && has("STRIPE_WEBHOOK_SECRET") ? null : "Stripe needs the secret key and the webhook signing secret.";
  }
  const any = PROVIDER_SETTING_FIELDS.some((field) => field.provider === "twilio" && has(field.key));
  if (!any) return null;
  if (!has("TWILIO_ACCOUNT_SID") || !has("TWILIO_AUTH_TOKEN")) return "Twilio needs the Account SID and Auth Token.";
  if (!has("TWILIO_FROM_NUMBER") && !has("TWILIO_MESSAGING_SERVICE_SID")) return "Twilio needs a phone number or a Messaging Service SID.";
  return null;
}

/**
 * Works out what to write. Blank values leave a saved value as it is, so the
 * page never has to send secrets back. Throws with a message for the owner.
 */
export function planSettingsUpdate(current: SettingsMap, values: Record<string, unknown>, clear: unknown[] = []): SettingsPlan {
  const upserts: SettingsMap = {};
  const deletes: string[] = [];

  for (const key of clear) {
    if (typeof key !== "string" || !isProviderSettingKey(key)) throw new Error("Unknown setting.");
    if (current[key]) deletes.push(key);
  }

  for (const [key, raw] of Object.entries(values)) {
    if (!isProviderSettingKey(key)) throw new Error("Unknown setting.");
    if (typeof raw !== "string") throw new Error("Settings must be text.");
    const value = raw.trim();
    if (!value) continue;
    if (value.length > 500 || CONTROL_CHARS.test(value)) throw new Error("That value is too long or has hidden characters.");
    const formatError = checkFormat(key, value);
    if (formatError) throw new Error(formatError);
    if (deletes.includes(key)) throw new Error("A setting can't be saved and cleared at once.");
    if (current[key] !== value) upserts[key] = value;
  }

  const next: SettingsMap = { ...current, ...upserts };
  for (const key of deletes) delete next[key];

  for (const provider of ["mailgun", "twilio", "stripe"] as const) {
    const error = groupError(provider, next);
    if (error) throw new Error(error);
  }

  return { upserts, deletes, next };
}

// ---------------------------------------------------------------------------
// Loading into process.env

type Env = Record<string, string | undefined>;

/** Values the isolate started with (Cloudflare secrets), kept so a cleared setting falls back to them. */
const baseline = new Map<string, string | undefined>();
const saved = new Set<string>();
let loadedAt = 0;

function processEnv(): Env {
  return (globalThis as { process?: { env?: Env } }).process?.env ?? {};
}

export function applyProviderSettings(values: SettingsMap, env: Env = processEnv()): void {
  saved.clear();
  for (const key of PROVIDER_SETTING_KEYS) {
    if (!baseline.has(key)) baseline.set(key, env[key]);
    const value = values[key];
    if (value) {
      env[key] = value;
      saved.add(key);
    } else {
      const original = baseline.get(key);
      if (original === undefined) delete env[key];
      else env[key] = original;
    }
  }
}

/** Where the value in force comes from: this page, a Cloudflare secret, or nowhere. */
export function settingSource(key: string, env: Env = processEnv()): "admin" | "cloudflare" | null {
  if (saved.has(key)) return "admin";
  return env[key] ? "cloudflare" : null;
}

export type SettingRow = { key: string; value_encrypted: string };

export async function decryptRows(rows: SettingRow[], secret: string): Promise<SettingsMap> {
  const values: SettingsMap = {};
  for (const row of rows) {
    if (!isProviderSettingKey(row.key)) continue;
    try {
      values[row.key] = await decryptSetting(row.value_encrypted, secret);
    } catch {
      // Never log the value; the key name is enough to find it.
      console.error(`[provider-settings] could not decrypt ${row.key}`);
    }
  }
  return values;
}

/**
 * Loads saved settings into process.env unless they were loaded in the last
 * maxAgeMs. A missing table (migration not run yet) counts as no settings.
 */
export async function refreshProviderSettings(
  loadRows: () => Promise<SettingRow[]>,
  secret: string | undefined,
  { maxAgeMs = 30_000, now = Date.now(), env }: { maxAgeMs?: number; now?: number; env?: Env } = {},
): Promise<void> {
  if (!secret || now - loadedAt < maxAgeMs) return;
  loadedAt = now;
  let rows: SettingRow[] = [];
  try {
    rows = await loadRows();
  } catch (error) {
    if (!(error instanceof Error && /no such table/i.test(error.message))) throw error;
  }
  applyProviderSettings(await decryptRows(rows, secret), env);
}

/** For tests. */
export function resetProviderSettingsState(): void {
  baseline.clear();
  saved.clear();
  loadedAt = 0;
}
