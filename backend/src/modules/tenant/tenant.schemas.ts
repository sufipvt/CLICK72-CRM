import { TENANT_STATUSES, TenantSettingsPatchSchema, TenantSettingsSchema } from "@click72/shared";
import { z } from "@hono/zod-openapi";

// Old IANA names browsers still report, stored under their current names (D-026). ICU itself resolves
// "Asia/Kolkata" to "Asia/Calcutta", so the resolved name alone is not enough.
const TIMEZONE_ALIASES: Record<string, string> = {
  "Asia/Calcutta": "Asia/Kolkata",
  "Asia/Katmandu": "Asia/Kathmandu",
  "Asia/Saigon": "Asia/Ho_Chi_Minh",
  "Asia/Rangoon": "Asia/Yangon",
  "Europe/Kiev": "Europe/Kyiv",
};

/**
 * The zone's stored name, or null when it is not allowed. Only named IANA zones ("Area/City") that Intl knows,
 * or exactly "UTC". Offsets ("+05:30", "GMT+5", "Etc/GMT-5") are refused: they ignore daylight saving.
 */
export function normaliseTimeZone(raw: string): string | null {
  if (raw !== "UTC" && (!raw.includes("/") || raw.startsWith("Etc/"))) return null;
  let resolved: string;
  try {
    resolved = new Intl.DateTimeFormat("en", { timeZone: raw }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
  return TIMEZONE_ALIASES[resolved] ?? resolved;
}

// fallback "none": an unknown region gives undefined instead of echoing the code back.
const regionNames = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
// CLDR also names these, but they are not countries: Unknown Region, EU, Eurozone, UN, Outlying Oceania.
const NOT_COUNTRIES = new Set(["ZZ", "EU", "EZ", "UN", "QO"]);

export function isCountryCode(code: string): boolean {
  return /^[A-Z]{2}$/.test(code) && !NOT_COUNTRIES.has(code) && regionNames.of(code) !== undefined;
}

const AddressSchema = z
  .strictObject({
    line1: z.string().trim().max(200).optional(),
    line2: z.string().trim().max(200).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    postalCode: z.string().trim().max(20).optional(),
  })
  .openapi("BusinessAddress");

// Re-wrapped with this file's `z`: zod v4 adds methods per instance, so a schema built in shared before
// @hono/zod-openapi loaded has no `.openapi()`. The field rules still come from shared.
export const TenantSettingsResponseSchema = z.strictObject(TenantSettingsSchema.shape).openapi("BusinessSettings", {
  description: "Defaults are filled in for settings nobody has changed yet.",
});

export const TenantProfileSchema = z
  .object({
    id: z.uuid(),
    name: z.string().openapi({ example: "Demo Business" }),
    businessEmail: z.string().nullable(),
    businessPhone: z.string().nullable(),
    timezone: z.string().openapi({ example: "Asia/Kolkata" }),
    defaultCountry: z.string().length(2).openapi({ example: "IN" }),
    address: AddressSchema.nullable(),
    status: z.enum(TENANT_STATUSES).openapi({
      description: "read_only: reads work, writes give 403 TENANT_READ_ONLY. Suspended businesses never get here.",
    }),
    settings: TenantSettingsResponseSchema,
  })
  .openapi("BusinessProfile");

export type TenantProfile = z.infer<typeof TenantProfileSchema>;

export const TenantPatchSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Enter the business name.").max(120).optional(),
    businessEmail: z
      .string()
      .trim()
      .max(254, "Enter a valid email address.")
      .pipe(z.email("Enter a valid email address."))
      .nullable()
      .optional(),
    businessPhone: z
      .string()
      .trim()
      .regex(/^\+?[0-9][0-9 ()-]{5,19}$/, "Enter a valid phone number.")
      .nullable()
      .optional(),
    timezone: z
      .string()
      .max(64)
      .refine((tz) => normaliseTimeZone(tz) !== null, "Pick a timezone from the list.")
      .optional()
      .openapi({
        example: "Asia/Kolkata",
        description:
          "Named IANA zone (Area/City) or UTC; no offsets. Old names (Asia/Calcutta) are stored as current ones.",
      }),
    defaultCountry: z
      .string()
      .refine(isCountryCode, "Use a two-letter country code, such as IN.")
      .optional()
      .openapi({ example: "IN", description: "ISO 3166-1 alpha-2, capital letters." }),
    address: AddressSchema.nullable().optional(),
    settings: z.strictObject(TenantSettingsPatchSchema.shape).optional().openapi({
      description: "Only the keys sent change; the others keep their stored values.",
    }),
  })
  .openapi("BusinessProfileUpdate");

export type TenantPatch = z.infer<typeof TenantPatchSchema>;
