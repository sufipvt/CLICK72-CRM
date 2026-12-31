import { z } from "zod";
import { DEFAULT_REMINDER_OFFSET_MIN } from "./limits";

// Business settings stored in `tenants.settings` (docs/03, D-026). Keys are camelCase in the database too,
// exactly as the API sends them, so nothing maps between the two.

/** What happens when a Won/Lost lead gets a repeat enquiry (docs/01 §5.8). */
export const DUPLICATE_POLICIES = ["note_only", "reopen"] as const;
export type DuplicatePolicy = (typeof DUPLICATE_POLICIES)[number];

export const REMINDER_DEFAULT_MAX_MIN = 10_080; // one week

const fields = {
  reminderDefaultMin: z.number().int().min(0).max(REMINDER_DEFAULT_MAX_MIN),
  duplicatePolicy: z.enum(DUPLICATE_POLICIES),
  allowManagerExport: z.boolean(),
  mfaRequired: z.boolean(),
  leadNumberPrefix: z.string().regex(/^[A-Z0-9-]{1,12}$/, "Use 1 to 12 capital letters, digits or dashes."),
};

export const TenantSettingsSchema = z.strictObject(fields);
export type TenantSettings = z.infer<typeof TenantSettingsSchema>;

/** PATCH body for settings: any subset, unknown keys rejected. Merged into the stored settings key by key. */
export const TenantSettingsPatchSchema = z.strictObject(fields).partial();
export type TenantSettingsPatch = z.infer<typeof TenantSettingsPatchSchema>;

/** What a business has before anyone changes a setting. */
export const TENANT_SETTINGS_DEFAULTS: TenantSettings = {
  reminderDefaultMin: DEFAULT_REMINDER_OFFSET_MIN,
  duplicatePolicy: "note_only",
  allowManagerExport: false,
  mfaRequired: false,
  leadNumberPrefix: "C72-LEAD",
};

export function storedSettingsObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

/** Merges known keys stored in `tenants.settings` over `TENANT_SETTINGS_DEFAULTS`. */
export function resolveTenantSettings(value: unknown): TenantSettings {
  const stored = storedSettingsObject(value);
  const known: Record<string, unknown> = {};
  for (const key of Object.keys(TENANT_SETTINGS_DEFAULTS)) {
    if (key in stored) known[key] = stored[key];
  }
  return { ...TENANT_SETTINGS_DEFAULTS, ...known } as TenantSettings;
}

export function formatLeadDisplayNumber(
  leadNumber: number | bigint,
  prefix: string = TENANT_SETTINGS_DEFAULTS.leadNumberPrefix,
): string {
  return `${prefix}-${String(leadNumber).padStart(6, "0")}`;
}
