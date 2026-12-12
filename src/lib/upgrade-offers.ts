import { isEventTierUpgrade, type AccountPlan } from "./entitlements";

/**
 * Machine-readable limit errors and the upgrades a host can buy to clear them.
 * Pure and client-safe: API routes build the bodies, UI reads them back.
 */

export type LimitCode = "event_limit" | "guest_limit";

/** Which paid upgrades would lift the limit for this host and event. */
export interface UpgradeOptions {
  /** One-time Event Pass for this event (raises it to the pass's guest limit). */
  eventPass: boolean;
  /** SealSend Pro annual plan for the account. */
  pro: boolean;
}

export interface LimitErrorBody {
  error: string;
  code: LimitCode;
  /** The limit that was hit (events or guests). */
  limit: number;
  upgrade: UpgradeOptions;
}

export const EVENT_LIMIT_MESSAGE = "This plan supports one active event. Archive the current event before creating another.";

/** Only free accounts are offered paid upgrades; beta and Pro accounts get none. */
function canBuy(accountPlan: AccountPlan): boolean {
  return accountPlan === "free";
}

export function eventLimitError(accountPlan: AccountPlan): LimitErrorBody {
  return {
    error: EVENT_LIMIT_MESSAGE,
    code: "event_limit",
    limit: 1,
    upgrade: { eventPass: false, pro: canBuy(accountPlan) },
  };
}

export function guestLimitError(
  accountPlan: AccountPlan,
  eventTier: string,
  limit: number,
  error: string = `This event is limited to ${limit} guests.`,
): LimitErrorBody {
  return {
    error,
    code: "guest_limit",
    limit,
    upgrade: {
      eventPass: canBuy(accountPlan) && isEventTierUpgrade(eventTier, "event_pass"),
      pro: canBuy(accountPlan),
    },
  };
}

/** Reads a limit error back from a response body, or null when it is anything else. */
export function readLimitError(body: unknown): LimitErrorBody | null {
  if (!body || typeof body !== "object") return null;
  const value = body as Record<string, unknown>;
  if (value.code !== "event_limit" && value.code !== "guest_limit") return null;
  const upgrade = (value.upgrade && typeof value.upgrade === "object" ? value.upgrade : {}) as Record<string, unknown>;
  return {
    error: typeof value.error === "string" ? value.error : "",
    code: value.code,
    limit: typeof value.limit === "number" ? value.limit : 0,
    upgrade: { eventPass: upgrade.eventPass === true, pro: upgrade.pro === true },
  };
}

export function hasUpgrade(upgrade: UpgradeOptions | null | undefined): boolean {
  return Boolean(upgrade && (upgrade.eventPass || upgrade.pro));
}

export type PlanIntent = "event_pass";

/** The `?plan=` a host carried from pricing or sign-up. Only Event Pass is acted on in the builder. */
export function parsePlanIntent(value: unknown): PlanIntent | null {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "event_pass" ? "event_pass" : null;
}

/** Adds `plan=` to a same-site path, keeping any query it already has. */
export function withPlanIntent(path: string, plan: PlanIntent | null | undefined): string {
  if (!plan) return path;
  return `${path}${path.includes("?") ? "&" : "?"}plan=${plan}`;
}
