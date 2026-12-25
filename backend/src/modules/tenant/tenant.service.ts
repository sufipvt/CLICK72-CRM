import { TENANT_SETTINGS_DEFAULTS, type TenantStatus } from "@click72/shared";
import { Prisma } from "../../generated/prisma";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import { normaliseTimeZone, type TenantPatch, type TenantProfile, TenantProfileSchema } from "./tenant.schemas";

const PROFILE_SELECT = {
  id: true,
  name: true,
  businessEmail: true,
  businessPhone: true,
  timezone: true,
  defaultCountry: true,
  address: true,
  status: true,
  settings: true,
} as const;

/** The stored `mfaRequired` setting; unset reads as the default, false (D-029). */
export function mfaRequiredIn(settings: unknown): boolean {
  return storedSettings(settings).mfaRequired === true;
}

function storedSettings(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

async function readProfile(tx: TxClient, tenantId: string): Promise<TenantProfile> {
  const row = await tx.tenant.findUnique({ where: { id: tenantId }, select: PROFILE_SELECT });
  if (!row) throw AppError.notFound();
  // parse: defaults fill unset keys, and a stray stored key never reaches the client.
  return TenantProfileSchema.parse({
    ...row,
    status: row.status as TenantStatus,
    settings: { ...TENANT_SETTINGS_DEFAULTS, ...pickKnown(storedSettings(row.settings)) },
  });
}

function pickKnown(stored: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(TENANT_SETTINGS_DEFAULTS)) if (key in stored) out[key] = stored[key];
  return out;
}

export async function getTenantProfile(ctx: TenantAccess): Promise<TenantProfile> {
  return db.withTenant(ctx, (tx) => readProfile(tx, ctx.tenantId));
}

export const MFA_SELF_LOCK_MESSAGE = "Turn on two-step login for your own account first.";

/**
 * PATCH /t/{tenantId}. Settings merge key by key into what is stored (D-026); audit lists field names only.
 * Turning `mfaRequired` on needs the caller to have MFA themselves, or they would lock themselves out (D-029).
 */
export async function updateTenantProfile(
  ctx: TenantAccess,
  patch: TenantPatch,
  meta: RequestMeta,
  callerMfaEnabled: boolean,
): Promise<TenantProfile> {
  if (patch.settings?.mfaRequired === true && !callerMfaEnabled) {
    throw AppError.invalid(MFA_SELF_LOCK_MESSAGE, [{ path: "settings.mfaRequired", message: MFA_SELF_LOCK_MESSAGE }]);
  }
  return db.withTenant(ctx, async (tx) => {
    const current = await tx.tenant.findUnique({ where: { id: ctx.tenantId }, select: { settings: true } });
    if (!current) throw AppError.notFound();

    const data: Prisma.TenantUpdateInput = {};
    const changed: string[] = [];
    if (patch.name !== undefined) {
      data.name = patch.name;
      changed.push("name");
    }
    if (patch.businessEmail !== undefined) {
      data.businessEmail = patch.businessEmail;
      changed.push("businessEmail");
    }
    if (patch.businessPhone !== undefined) {
      data.businessPhone = patch.businessPhone;
      changed.push("businessPhone");
    }
    if (patch.timezone !== undefined) {
      data.timezone = normaliseTimeZone(patch.timezone) ?? patch.timezone;
      changed.push("timezone");
    }
    if (patch.defaultCountry !== undefined) {
      data.defaultCountry = patch.defaultCountry;
      changed.push("defaultCountry");
    }
    if (patch.address !== undefined) {
      data.address = patch.address === null ? Prisma.DbNull : patch.address;
      changed.push("address");
    }
    if (patch.settings !== undefined && Object.keys(patch.settings).length > 0) {
      data.settings = { ...storedSettings(current.settings), ...patch.settings } as Prisma.InputJsonObject;
      for (const key of Object.keys(patch.settings)) changed.push(`settings.${key}`);
    }

    if (changed.length > 0) {
      await tx.tenant.update({ where: { id: ctx.tenantId }, data });
      await audit(tx, {
        tenantId: ctx.tenantId,
        actorType: "user",
        actorUserId: ctx.userId,
        action: "tenant.updated",
        entityType: "tenant",
        entityId: ctx.tenantId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
        metadata: { changed },
      });
    }
    return readProfile(tx, ctx.tenantId);
  });
}
