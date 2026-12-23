import { DEFAULT_LEAD_SOURCES, DEFAULT_LOST_REASONS, SYSTEM_ROLE_KEYS, type SystemRoleKey } from "@click72/shared";
import type { TxClient } from "../../lib/db";
import { uuidv7 } from "../../lib/time";

export interface NewBusiness {
  tenantId: string;
  name: string;
  slug?: string | null;
  timezone: string;
  defaultCountry: string;
  /** Users must exist already. Register passes the owner; the seed passes its whole demo team. */
  members: { id: string; userId: string; role: SystemRoleKey }[];
  now: Date;
  /** Ids for default lead sources and lost reasons (n from 1). The seed passes fixed ids; default UUIDv7. */
  idFor?: (kind: "source" | "reason", n: number) => string;
  /** Seed only: skip rows that exist, so a second run changes nothing. Register must never skip. */
  skipDuplicates?: boolean;
}

/**
 * Everything a new business starts with (docs/01 §5.12, D-023, D-027): the tenant (`trial`), memberships with
 * system roles, default lead sources and lost reasons, and the `lead_number` counter. Settings stay `{}`:
 * GET fills TENANT_SETTINGS_DEFAULTS for unset keys (D-026), so defaults stay current.
 * Registration and the seed both call this inside one `withTenant({ tenantId })` transaction, so they can't drift.
 */
export async function createBusinessWithDefaults(tx: TxClient, b: NewBusiness): Promise<void> {
  const { tenantId, now } = b;
  const skipDuplicates = b.skipDuplicates ?? false;
  const idFor = b.idFor ?? (() => uuidv7());

  const roles = await tx.role.findMany({ where: { tenantId: null, isSystem: true } });
  const roleIds = new Map(roles.map((r) => [r.key, r.id]));
  const missing = SYSTEM_ROLE_KEYS.filter((key) => !roleIds.has(key));
  if (missing.length > 0) throw new Error(`System roles missing (${missing.join(", ")}). Run db:migrate first.`);

  await tx.tenant.createMany({
    data: [
      {
        id: tenantId,
        name: b.name,
        slug: b.slug ?? null,
        timezone: b.timezone,
        defaultCountry: b.defaultCountry,
        status: "trial",
      },
    ],
    skipDuplicates,
  });
  await tx.tenantUser.createMany({
    data: b.members.map((m) => ({
      id: m.id,
      tenantId,
      userId: m.userId,
      roleId: roleIds.get(m.role) as string,
      joinedAt: now,
    })),
    skipDuplicates,
  });
  await tx.leadSource.createMany({
    data: DEFAULT_LEAD_SOURCES.map((s, i) => ({ id: idFor("source", i + 1), tenantId, ...s })),
    skipDuplicates,
  });
  await tx.lostReason.createMany({
    data: DEFAULT_LOST_REASONS.map((r, i) => ({ id: idFor("reason", i + 1), tenantId, sortOrder: i + 1, ...r })),
    skipDuplicates,
  });
  await tx.tenantCounter.createMany({ data: [{ tenantId, key: "lead_number", value: 0 }], skipDuplicates });
}
