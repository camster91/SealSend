import { getEventTemplate, type EventTemplate } from "@/lib/event-templates";
import { isValidRelativePath } from "@/lib/utils";

/** Where a brand-new account goes when nothing else was asked for: straight into the event builder. */
export const NEW_ACCOUNT_DESTINATION = "/events/new";

const AUTH_PAGES = ["/login", "/signup", "/forgot-password", "/callback"];

/** A same-site path that is safe to send someone to after they sign in, or null. */
export function safeRedirect(value: string | null | undefined): string | null {
  if (!value || !isValidRelativePath(value)) return null;
  const pathname = new URL(value, "https://sealsend.invalid").pathname;
  if (AUTH_PAGES.some((page) => pathname === page || pathname.startsWith(`${page}/`))) return null;
  return value;
}

/**
 * Where the sign-up form sends someone once their account is ready. A page they
 * were heading to wins, then a plan they picked on the pricing page, and
 * otherwise the event builder, which is what the sign-up page promises.
 */
export function signupDestination(redirect: string | null | undefined, plan: string | null | undefined): string {
  const target = safeRedirect(redirect);
  if (target) return target;
  if (plan) return `/dashboard?plan=${encodeURIComponent(plan)}`;
  return NEW_ACCOUNT_DESTINATION;
}

/** Link between the sign-in and sign-up pages that keeps where the visitor was going. */
export function authSwitchHref(
  page: "/login" | "/signup",
  { redirect, plan, source }: { redirect?: string | null; plan?: string | null; source?: string | null },
): string {
  const params = new URLSearchParams();
  const target = safeRedirect(redirect);
  if (target) params.set("redirect", target);
  if (plan) params.set("plan", plan);
  if (source) params.set("source", source);
  const query = params.toString();
  return query ? `${page}?${query}` : page;
}

/** True when the redirect leads into the event builder. */
export function startsEventCreation(redirect: string | null | undefined): boolean {
  const target = safeRedirect(redirect);
  return !!target && new URL(target, "https://sealsend.invalid").pathname === NEW_ACCOUNT_DESTINATION;
}

/** The template a visitor picked before signing in, when the redirect is the builder with a known template. */
export function pickedTemplate(redirect: string | null | undefined): EventTemplate | undefined {
  if (!startsEventCreation(redirect)) return undefined;
  const templateId = new URL(redirect!, "https://sealsend.invalid").searchParams.get("template") ?? undefined;
  return getEventTemplate(templateId);
}
