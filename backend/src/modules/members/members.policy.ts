import type { Prisma } from "../../generated/prisma";
import type { TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import type { TenantAccess } from "../../middleware/request-id";

/**
 * Which members a caller may see (docs/01 §4.2 `user.view`, docs/04 §3.1, D-028). The only place a role key
 * decides member scope: owner → everyone; manager → members of teams they manage, plus themselves;
 * anyone else → only themselves. RLS keeps it inside the business underneath.
 */
export function scopeWhere(ctx: TenantAccess): Prisma.TenantUserWhereInput {
  if (ctx.roleKey === "owner") return {};
  if (ctx.roleKey === "manager") {
    return {
      OR: [
        { id: ctx.membershipId },
        { teamMembers: { some: { team: { members: { some: { tenantUserId: ctx.membershipId, isManager: true } } } } } },
      ],
    };
  }
  return { id: ctx.membershipId };
}

/** 404 unless membership `id` is in the caller's scope (out of scope reads as missing, docs/04 §3). */
export async function assertCan(tx: TxClient, ctx: TenantAccess, id: string): Promise<void> {
  const row = await tx.tenantUser.findFirst({ where: { AND: [scopeWhere(ctx), { id }] }, select: { id: true } });
  if (!row) throw AppError.notFound();
}
