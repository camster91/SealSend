import { BETA_MODE, EVENT_PASS, PRO_ANNUAL, PUBLIC_PRICING_PLANS, SMS_TOP_UP } from "@/lib/constants";

/** "$12" for whole dollars, "$124.99" otherwise. */
export const usd = (dollars: number) => `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}`;

const freePlan = PUBLIC_PRICING_PLANS.find((plan) => plan.id === "free")!;

export const EVENT_PASS_PRICE = usd(EVENT_PASS.priceCents / 100);
export const PRO_PRICE = usd(PRO_ANNUAL.price);
export const SMS_TOP_UP_PRICE = usd(SMS_TOP_UP.priceCents / 100);
export const SMS_TOP_UP_LABEL = `${SMS_TOP_UP.segments} more for ${SMS_TOP_UP_PRICE}`;
export const FREE_GUESTS = freePlan.guests;
export const PRO_GUESTS = PRO_ANNUAL.guestsPerEvent.toLocaleString("en-US");

/** One answer to "what does it cost / how many events or guests" once paid plans are on sale. */
export const PAID_CAPACITY_ANSWER =
  `Start free with one active event for up to ${FREE_GUESTS} guests. An Event Pass (${EVENT_PASS_PRICE} USD, one time) covers one event for up to ${EVENT_PASS.guestsPerEvent} guests, and SealSend Pro (${PRO_PRICE} USD a year) gives you unlimited events with up to ${PRO_GUESTS} guests each.`;

/** Follows a feature that free events don't have once paid plans are on (src/lib/entitlements.ts). */
export const NEEDS_PASS_NOTE = BETA_MODE ? "" : ` Needs an ${EVENT_PASS.name} or ${PRO_ANNUAL.name}.`;
