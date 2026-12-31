import type { Prisma } from "../../generated/prisma";
import type { TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import type { TenantAccess } from "../../middleware/request-id";

function roleScopeWhere(ctx: TenantAccess): Prisma.LeadWhereInput {
  if (ctx.roleKey === "owner") return {};
  if (ctx.roleKey === "manager") {
    return {
      OR: [
        { assignedUserId: null },
        {
          assignedUser: {
            teamMembers: {
              some: {
                team: {
                  members: {
                    some: { tenantUserId: ctx.membershipId, isManager: true },
                  },
                },
              },
            },
          },
        },
      ],
    };
  }
  return { assignedUserId: ctx.membershipId };
}

/**
 * Which leads a caller may see (docs/01 §4.2, docs/04 §3.1, D-032).
 * - owner: all leads
 * - manager: leads assigned to members of teams they manage, plus unassigned leads
 * - salesperson: only leads assigned to them (`tenant_users.id = ctx.membershipId`)
 *
 * Archived leads are hidden unless `includeArchived: true` AND the caller has `lead.restore` (owner).
 * Reused by GET, duplicate 409 visibility, and upcoming 2.2 list/search/exports.
 */
export function scopeWhere(ctx: TenantAccess, opts: { includeArchived?: boolean } = {}): Prisma.LeadWhereInput {
  const base = roleScopeWhere(ctx);
  const canSeeArchived = opts.includeArchived === true && ctx.permissions.includes("lead.restore");
  return canSeeArchived ? base : { AND: [base, { archivedAt: null }] };
}

/** 404 unless lead `id` exists in this business and is visible to the caller (docs/04 §3). */
export async function assertCan(tx: TxClient, ctx: TenantAccess, id: string): Promise<void> {
  const row = await tx.lead.findFirst({
    where: { AND: [scopeWhere(ctx, { includeArchived: true }), { id }] },
    select: { id: true },
  });
  if (!row) throw AppError.notFound();
}
