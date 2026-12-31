import { type CountryCode, parsePhoneNumberFromString } from "libphonenumber-js/min";

export interface NormalisedPhone {
  e164: string | null;
  valid: boolean;
}

function normaliseCountryCode(raw: string | undefined): CountryCode {
  if (typeof raw === "string" && /^[A-Za-z]{2}$/.test(raw)) {
    return raw.toUpperCase() as CountryCode;
  }
  return "IN";
}

/**
 * Normalises a raw phone string into E.164 using `libphonenumber-js/min` (D-032).
 * Accepts spaces, dashes, brackets, leading 0, `+91`, and `0091`.
 * Unparseable inputs yield `{ e164: null, valid: false }` so the lead can still be saved with `phone_raw`.
 */
export function normalisePhone(raw: string, defaultCountry = "IN"): NormalisedPhone {
  const trimmed = raw.trim();
  if (!trimmed) return { e164: null, valid: false };

  const country = normaliseCountryCode(defaultCountry);
  const direct = parsePhoneNumberFromString(trimmed, country);
  if (direct?.isValid()) {
    return { e164: direct.number, valid: true };
  }

  // Some callers enter international numbers with a `00` IDD prefix even when defaultCountry uses a different IDD.
  const compact = trimmed.replace(/[\s\-().]/g, "");
  if (compact.startsWith("00") && compact.length > 2 && /^\d+$/.test(compact)) {
    const iddFallback = parsePhoneNumberFromString(`+${compact.slice(2)}`, country);
    if (iddFallback?.isValid()) {
      return { e164: iddFallback.number, valid: true };
    }
  }

  return { e164: null, valid: false };
}
