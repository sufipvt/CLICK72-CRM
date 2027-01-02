import type { FieldNamesMarkedBoolean } from "react-hook-form";
import { z } from "zod";
import type { BusinessProfile, BusinessProfileUpdate } from "@/features/tenant/tenant-api";

const FALLBACK_COUNTRY_CODES = [
  "AE",
  "AU",
  "BD",
  "BR",
  "CA",
  "CH",
  "DE",
  "ES",
  "FR",
  "GB",
  "ID",
  "IE",
  "IN",
  "IT",
  "JP",
  "KE",
  "MY",
  "NG",
  "NL",
  "NZ",
  "PH",
  "QA",
  "SA",
  "SG",
  "TH",
  "US",
  "VN",
  "ZA",
];

const EXCLUDED_REGIONS = new Set(["ZZ", "EU", "EZ", "UN", "QO"]);

export function buildCountryOptions(currentCode: string): Array<{ code: string; label: string }> {
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  const codes = new Set<string>();

  try {
    const supported = (Intl as unknown as { supportedValuesOf?: (key: string) => string[] }).supportedValuesOf?.(
      "region",
    );
    if (Array.isArray(supported) && supported.length > 0) {
      for (const code of supported) {
        if (/^[A-Z]{2}$/.test(code) && !EXCLUDED_REGIONS.has(code)) {
          codes.add(code);
        }
      }
    }
  } catch {
    // Fallback below when runtime does not expose region list in supportedValuesOf
  }

  if (codes.size === 0) {
    for (const code of FALLBACK_COUNTRY_CODES) {
      codes.add(code);
    }
  }

  if (currentCode) {
    codes.add(currentCode);
  }

  return Array.from(codes)
    .map((code) => {
      const name = display.of(code);
      return {
        code,
        label: name ? `${name} (${code})` : code,
      };
    })
    .sort((a, b) => a.label.localeCompare(b.label));
}

export function getCountryName(code: string | undefined): string {
  if (!code) return "your business country";
  const display = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
  return display.of(code) ?? code;
}

export const REMINDER_PRESETS = [
  { label: "15 min", value: 15 },
  { label: "30 min", value: 30 },
  { label: "1 hour", value: 60 },
  { label: "1 day", value: 1440 },
] as const;

export const businessFormSchema = z.object({
  name: z.string().trim().min(1, "Enter the business name.").max(120, "Use at most 120 characters."),
  businessEmail: z
    .string()
    .trim()
    .refine((val) => val === "" || z.string().email().safeParse(val).success, "Enter a valid email address."),
  businessPhone: z
    .string()
    .trim()
    .refine((val) => val === "" || /^\+?[0-9][0-9 ()-]{5,19}$/.test(val), "Enter a valid phone number."),
  timezone: z.string().trim().min(1, "Pick a timezone from the list."),
  defaultCountry: z
    .string()
    .trim()
    .regex(/^[A-Z]{2}$/, "Use a two-letter country code, such as IN."),
  address: z.object({
    line1: z.string().trim().max(200, "Use at most 200 characters."),
    line2: z.string().trim().max(200, "Use at most 200 characters."),
    city: z.string().trim().max(100, "Use at most 100 characters."),
    state: z.string().trim().max(100, "Use at most 100 characters."),
    postalCode: z.string().trim().max(20, "Use at most 20 characters."),
  }),
  settings: z.object({
    reminderDefaultMin: z.coerce
      .number()
      .int("Enter a whole number of minutes.")
      .min(0, "Must be 0 or more minutes.")
      .max(10080, "Use at most 10080 minutes (7 days)."),
    duplicatePolicy: z.enum(["note_only", "reopen"]),
    allowManagerExport: z.boolean(),
    mfaRequired: z.boolean(),
    leadNumberPrefix: z
      .string()
      .trim()
      .regex(/^[A-Z0-9-]{1,12}$/, "Use 1–12 capital letters, digits, or dashes."),
  }),
});

export type BusinessFormInput = z.input<typeof businessFormSchema>;
export type BusinessFormValues = z.infer<typeof businessFormSchema>;

export function toFormValues(profile: BusinessProfile): BusinessFormValues {
  return {
    name: profile.name,
    businessEmail: profile.businessEmail ?? "",
    businessPhone: profile.businessPhone ?? "",
    timezone: profile.timezone,
    defaultCountry: profile.defaultCountry,
    address: {
      line1: profile.address?.line1 ?? "",
      line2: profile.address?.line2 ?? "",
      city: profile.address?.city ?? "",
      state: profile.address?.state ?? "",
      postalCode: profile.address?.postalCode ?? "",
    },
    settings: {
      reminderDefaultMin: profile.settings.reminderDefaultMin,
      duplicatePolicy: profile.settings.duplicatePolicy,
      allowManagerExport: profile.settings.allowManagerExport,
      mfaRequired: profile.settings.mfaRequired,
      leadNumberPrefix: profile.settings.leadNumberPrefix,
    },
  };
}

/** 422 `fields[].path` values that map onto a form field (see docs/handoff/1.2-business-settings.md). */
export const FORM_FIELD_PATHS = new Set([
  "name",
  "businessEmail",
  "businessPhone",
  "timezone",
  "defaultCountry",
  "address.line1",
  "address.line2",
  "address.city",
  "address.state",
  "address.postalCode",
  "settings.reminderDefaultMin",
  "settings.duplicatePolicy",
  "settings.allowManagerExport",
  "settings.mfaRequired",
  "settings.leadNumberPrefix",
]);

/** Only the fields the user changed: the API merges `settings` keys and rejects unknown ones. */
export function buildProfilePatch(
  dirty: Partial<Readonly<FieldNamesMarkedBoolean<BusinessFormInput>>>,
  values: BusinessFormValues,
): BusinessProfileUpdate {
  const patch: BusinessProfileUpdate = {};

  if (dirty.name) patch.name = values.name;
  if (dirty.businessEmail) patch.businessEmail = values.businessEmail || null;
  if (dirty.businessPhone) patch.businessPhone = values.businessPhone || null;
  if (dirty.timezone) patch.timezone = values.timezone;
  if (dirty.defaultCountry) patch.defaultCountry = values.defaultCountry;

  if (dirty.address && Object.values(dirty.address).some(Boolean)) {
    const nextAddress: NonNullable<BusinessProfileUpdate["address"]> = {};
    if (values.address.line1) nextAddress.line1 = values.address.line1;
    if (values.address.line2) nextAddress.line2 = values.address.line2;
    if (values.address.city) nextAddress.city = values.address.city;
    if (values.address.state) nextAddress.state = values.address.state;
    if (values.address.postalCode) nextAddress.postalCode = values.address.postalCode;
    patch.address = Object.keys(nextAddress).length > 0 ? nextAddress : null;
  }

  if (dirty.settings) {
    const settingsPatch: NonNullable<BusinessProfileUpdate["settings"]> = {};
    if (dirty.settings.reminderDefaultMin) {
      settingsPatch.reminderDefaultMin = values.settings.reminderDefaultMin;
    }
    if (dirty.settings.duplicatePolicy) {
      settingsPatch.duplicatePolicy = values.settings.duplicatePolicy;
    }
    if (dirty.settings.allowManagerExport) {
      settingsPatch.allowManagerExport = values.settings.allowManagerExport;
    }
    if (dirty.settings.mfaRequired) {
      settingsPatch.mfaRequired = values.settings.mfaRequired;
    }
    if (dirty.settings.leadNumberPrefix) {
      settingsPatch.leadNumberPrefix = values.settings.leadNumberPrefix;
    }
    if (Object.keys(settingsPatch).length > 0) {
      patch.settings = settingsPatch;
    }
  }
  return patch;
}
