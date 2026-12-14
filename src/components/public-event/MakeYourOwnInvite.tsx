import { marketingSignupHref } from "@/lib/analytics/marketing-attribution";

/** Guests who came from someone's invite sign up as a referral. */
export const GUEST_SIGNUP_HREF = marketingSignupHref("referral");

/**
 * One quiet line under a guest's RSVP thanks. It is the host's invite, so
 * this stays small and only shows where the "Powered by" badge would.
 */
export function MakeYourOwnInvite() {
  return (
    <p className="mt-4 border-t border-green-200 pt-4 text-sm text-green-900">
      Planning something?{" "}
      <a href={GUEST_SIGNUP_HREF} className="inline-flex min-h-11 items-center font-medium underline underline-offset-2">
        Make your own invite with SealSend
      </a>
    </p>
  );
}
