import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import type { MeResponse } from "./me.schemas";

type Membership = MeResponse["memberships"][number];

/**
 * GET /me (D-024). Two steps, so RLS guards every business's data:
 * 1. `db.asIdentity` with the user id: the user row, and the user's own active `tenant_users` rows
 *    (tenant id + role id only), visible through the narrow `tenant_users_self_select` policy.
 * 2. Per business, `db.withTenant`: the business and the role, under the normal tenant_isolation policy.
 *    One short transaction per business; people belong to one or two, so this stays cheap.
 */
export async function getMe(userId: string): Promise<MeResponse> {
  const { user, memberships } = await db.asIdentity(
    async (tx) => {
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: { id: true, name: true, email: true, emailVerifiedAt: true, mfaEnabledAt: true },
      });
      const memberships = await tx.tenantUser.findMany({
        where: { userId, status: "active" },
        select: { tenantId: true, roleId: true },
      });
      return { user, memberships };
    },
    { userId },
  );
  // The session check just found this user; gone now means it was removed mid-request.
  if (!user) throw AppError.unauthenticated();

  const resolved: Membership[] = [];
  for (const m of memberships) {
    const row = await db.withTenant({ tenantId: m.tenantId, userId }, async (tx) => {
      const tenant = await tx.tenant.findUnique({
        where: { id: m.tenantId },
        select: { id: true, name: true, status: true, timezone: true, defaultCountry: true },
      });
      const role = await tx.role.findUnique({ where: { id: m.roleId }, select: { key: true, permissions: true } });
      if (!tenant || !role || tenant.status === "closed") return null;
      return {
        tenantId: tenant.id,
        tenantName: tenant.name,
        role: role.key,
        permissions: [...role.permissions].sort(),
        timezone: tenant.timezone,
        country: tenant.defaultCountry,
      };
    });
    if (row) resolved.push(row);
  }
  resolved.sort((a, b) => a.tenantName.localeCompare(b.tenantName) || a.tenantId.localeCompare(b.tenantId));

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      emailVerified: user.emailVerifiedAt !== null,
      mfaEnabled: user.mfaEnabledAt !== null,
    },
    memberships: resolved,
  };
}
