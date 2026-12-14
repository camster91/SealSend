import { getCountryCallingCode, isSupportedCountry, parsePhoneNumberFromString } from "libphonenumber-js";

/**
 * Country allowlist for every outbound SMS (sign-in codes, invites, reminders,
 * announcements). Texts to other countries can cost many times more and are
 * the usual target of SMS pumping, so we only text where SealSend operates.
 *
 * Numbers are matched by the region libphonenumber-js gives them. For +1 that
 * means US and CA numbers pass and Caribbean NANP areas (Jamaica, Bahamas and
 * so on) are refused, because they report their own region. US premium-rate
 * (+1 900) numbers still report US; Twilio refuses those itself.
 */
export const DEFAULT_SMS_ALLOWED_COUNTRIES = ["US", "CA"] as const;

/** Stored against a guest's send when their number is outside the allowlist. */
export const SMS_COUNTRY_NOT_ALLOWED = "SMS not available for this country";

/** Shown on the sign-in form. */
export const SMS_SIGN_IN_COUNTRY_MESSAGE = "Text-message sign-in isn't available for this country yet. Use your email instead.";

/** Parses SMS_ALLOWED_COUNTRIES ("US,CA"). Unknown or empty values fall back to the default. */
export function parseSmsAllowedCountries(raw: string | undefined = process.env.SMS_ALLOWED_COUNTRIES): Set<string> {
  const codes = (raw ?? "")
    .split(",")
    .map((code) => code.trim().toUpperCase())
    .filter((code) => isSupportedCountry(code));
  return new Set(codes.length > 0 ? codes : DEFAULT_SMS_ALLOWED_COUNTRIES);
}

/** True when an E.164 number belongs to an allowed country. Unparseable numbers are refused. */
export function isSmsCountryAllowed(phone: string, allowed: Set<string> = parseSmsAllowedCountries()): boolean {
  const parsed = parsePhoneNumberFromString(phone.trim());
  if (!parsed) return false;
  if (parsed.country) return allowed.has(parsed.country);
  // No region (e.g. a fictional 555 number): fall back to the calling code.
  for (const country of allowed) {
    if (isSupportedCountry(country) && getCountryCallingCode(country) === parsed.countryCallingCode) return true;
  }
  return false;
}

export class SmsCountryNotAllowedError extends Error {
  constructor() {
    super(SMS_COUNTRY_NOT_ALLOWED);
    this.name = "SmsCountryNotAllowedError";
  }
}

export function assertSmsCountryAllowed(phone: string, allowed?: Set<string>): void {
  if (!isSmsCountryAllowed(phone, allowed)) throw new SmsCountryNotAllowedError();
}
