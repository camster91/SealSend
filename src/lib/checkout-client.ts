/**
 * Starts Stripe checkout from the browser: POSTs to our checkout route and
 * sends the host to the returned Stripe URL. Never throws; returns an error in words.
 */

export type CheckoutResult = { ok: true } | { ok: false; error: string };

export interface CheckoutDeps {
  fetchImpl?: typeof fetch;
  navigate?: (url: string) => void;
}

const GENERIC = "We couldn't start checkout. Please try again.";
const UNAVAILABLE = "Checkout isn't available right now. Please try again later.";

/** Only send the host to an https checkout page. */
export function isSafeCheckoutUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  try {
    return new URL(url).protocol === "https:";
  } catch {
    return false;
  }
}

/** Turns a failed checkout response into words a host can read. */
export function describeCheckoutError(status: number, body: unknown): string {
  const message = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string"
    ? (body as { error: string }).error
    : "";
  if (status === 401) return "Please sign in again, then try checkout.";
  if (status === 429) return message || "Too many checkout attempts. Please try again later.";
  if (status === 503) return UNAVAILABLE;
  if ((status === 400 || status === 403) && message) return message;
  return GENERIC;
}

async function startCheckout(endpoint: string, payload: unknown, deps: CheckoutDeps = {}): Promise<CheckoutResult> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const navigate = deps.navigate ?? ((url: string) => window.location.assign(url));
  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: describeCheckoutError(res.status, body) };
    const url = body && typeof body === "object" ? (body as { url?: unknown }).url : undefined;
    if (!isSafeCheckoutUrl(url)) return { ok: false, error: GENERIC };
    navigate(url);
    return { ok: true };
  } catch {
    return { ok: false, error: GENERIC };
  }
}

/** One-time Event Pass for an event: POST /api/checkout. */
export function startEventPassCheckout(eventId: string, deps?: CheckoutDeps): Promise<CheckoutResult> {
  return startCheckout("/api/checkout", { eventId, tier: "event_pass" }, deps);
}

/** SealSend Pro annual plan: POST /api/subscriptions/checkout. */
export function startProCheckout(deps?: CheckoutDeps): Promise<CheckoutResult> {
  return startCheckout("/api/subscriptions/checkout", { plan: "pro_annual" }, deps);
}
