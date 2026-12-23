import handler from "vinext/server/fetch-handler";
import { refreshProviderSettings, type SettingRow } from "../src/lib/provider-settings";

type WorkerEnv = { CRON_SECRET?: string; NEXT_PUBLIC_SITE_URL?: string } & Record<string, unknown>;
type ExecutionContextLike = { waitUntil(promise: Promise<unknown>): void };
type FetchHandler = { fetch(request: Request, env: unknown, ctx: ExecutionContextLike): Promise<Response> | Response };

/**
 * Maps each Cron Trigger schedule (see cloudflare.config.ts) to the route that
 * the VPS crontab used to call. Host lifecycle emails and draft cleanup stay
 * off until their retention gates pass, as in ops/sealsend-maintenance.cron.
 */
export const CRON_ROUTES: Record<string, string> = {
  "* * * * *": "/api/cron/deliver-webhooks",
  // Scheduled announcements ("Send later") and automatic reminders. Both routes
  // skip the run while no email or SMS provider is configured.
  "*/5 * * * *": "/api/cron/send-announcements",
  "*/15 * * * *": "/api/cron/send-reminders",
  "10 3 * * *": "/api/cron/delete-accounts",
  "15 3 * * *": "/api/cron/cleanup-uploads",
};

const app = handler as unknown as FetchHandler;

type D1Like = { prepare(sql: string): { all<T>(): Promise<{ results: T[] }> } };

/** Loads the service keys saved on Settings > Email, SMS, payments and AI into process.env. */
async function loadProviderSettings(env: WorkerEnv): Promise<void> {
  const db = env.DB as D1Like | undefined;
  const secret = typeof env.SESSION_SECRET === "string" ? env.SESSION_SECRET : undefined;
  if (!db) return;
  try {
    await refreshProviderSettings(
      async () => (await db.prepare("SELECT key, value_encrypted FROM platform_settings").all<SettingRow>()).results,
      secret,
    );
  } catch (error) {
    // A settings problem must never take the site down; the Cloudflare secrets still apply.
    console.error("[provider-settings] refresh failed", error instanceof Error ? error.message : "");
  }
}

/**
 * next.config.ts rewrites /uploads/* to /api/uploads/*. Doing it here keeps the
 * route's long-lived Cache-Control header, which the generic rewrite path drops.
 */
function rewriteUploads(request: Request): Request {
  const url = new URL(request.url);
  if ((request.method !== "GET" && request.method !== "HEAD") || !url.pathname.startsWith("/uploads/")) return request;
  url.pathname = `/api${url.pathname}`;
  return new Request(url, request);
}

const worker = {
  async fetch(request: Request, env: WorkerEnv, ctx: ExecutionContextLike) {
    await loadProviderSettings(env);
    return app.fetch(rewriteUploads(request), env, ctx);
  },

  async scheduled(controller: { cron: string }, env: WorkerEnv, ctx: ExecutionContextLike) {
    const route = CRON_ROUTES[controller.cron];
    if (!route || !env.CRON_SECRET) return;
    await loadProviderSettings(env);
    const origin = env.NEXT_PUBLIC_SITE_URL ?? "https://sealsend.app";
    const request = new Request(`${origin}${route}`, { method: "POST", headers: { Authorization: `Bearer ${env.CRON_SECRET}` } });
    const response = await app.fetch(request, env, ctx);
    if (!response.ok) console.error(`[cron] ${route} returned ${response.status}`);
  },
};

export default worker;
