import type { SystemRoleKey, TenantUserStatus } from "@click72/shared";
import type { Prisma } from "../../generated/prisma";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { decodeCursor, encodeCursor } from "../../lib/pagination";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import { scopeWhere } from "./members.policy";
import type { Member, MemberListQuery, MemberPatch } from "./members.schemas";

// Members of a business (step 1.4, D-028). Every read goes through members.policy.ts.

export const LAST_OWNER_MESSAGE = "A business needs at least one active owner. Make someone else an owner first.";
const HANDOVER_FIRST_MESSAGE = "Hand over their leads first.";

export const MEMBER_SELECT = {
  id: true,
  userId: true,
  status: true,
  joinedAt: true,
  displayName: true,
  phone: true,
  user: { select: { name: true, email: true } },
  role: { select: { key: true } },
  teamMembers: { select: { isManager: true, team: { select: { id: true, name: true } } } },
} satisfies Prisma.TenantUserSelect;

type MemberRow = Prisma.TenantUserGetPayload<{ select: typeof MEMBER_SELECT }>;

export function toMember(row: MemberRow): Member {
  return {
    membershipId: row.id,
    userId: row.userId,
    name: row.user.name,
    email: row.user.email,
    displayName: row.displayName,
    phone: row.phone,
    role: row.role.key as SystemRoleKey,
    status: row.status as TenantUserStatus,
    teams: row.teamMembers
      .map((t) => ({ id: t.team.id, name: t.team.name, isManager: t.isManager }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    joinedAt: row.joinedAt?.toISOString() ?? null,
  };
}

function auditBase(ctx: TenantAccess, meta: RequestMeta, id: string) {
  return {
    tenantId: ctx.tenantId,
    actorType: "user" as const,
    actorUserId: ctx.userId,
    entityType: "member",
    entityId: id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  };
}

async function loadInScope(tx: TxClient, ctx: TenantAccess, id: string): Promise<MemberRow> {
  const row = await tx.tenantUser.findFirst({ where: { AND: [scopeWhere(ctx), { id }] }, select: MEMBER_SELECT });
  if (!row) throw AppError.notFound();
  return row;
}

/** The DB trigger `prevent_last_owner_loss` is the backstop for two owners demoting each other at once. */
export async function lastOwnerGuard<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    const text = err instanceof Error ? `${err.message} ${JSON.stringify((err as { meta?: unknown }).meta ?? "")}` : "";
    if (text.includes("last active owner")) throw AppError.conflict(LAST_OWNER_MESSAGE);
    throw err;
  }
}

async function assertNotLastOwner(tx: TxClient, row: MemberRow): Promise<void> {
  if (row.role.key !== "owner" || row.status !== "active") return;
  const others = await tx.tenantUser.count({
    where: { id: { not: row.id }, status: "active", role: { key: "owner" } },
  });
  if (others === 0) throw AppError.conflict(LAST_OWNER_MESSAGE);
}

// shortcut: ordered by membership id (UUIDv7, oldest first) so the cursor is one id; sort by name if asked.
export async function listMembers(
  ctx: TenantAccess,
  query: MemberListQuery,
): Promise<{ items: Member[]; nextCursor: string | null }> {
  const after = query.cursor ? decodeCursor<{ id?: unknown }>(query.cursor).id : undefined;
  if (after !== undefined && typeof after !== "string") throw AppError.invalidRequest("Invalid pagination cursor.");
  const where: Prisma.TenantUserWhereInput = {
    AND: [
      scopeWhere(ctx),
      query.role ? { role: { key: query.role } } : {},
      query.status ? { status: query.status } : {},
      query.teamId ? { teamMembers: { some: { teamId: query.teamId } } } : {},
      after ? { id: { gt: after } } : {},
    ],
  };
  const rows = await db.withTenant(ctx, (tx) =>
    tx.tenantUser.findMany({ where, select: MEMBER_SELECT, orderBy: { id: "asc" }, take: query.limit + 1 }),
  );
  const page = rows.slice(0, query.limit);
  const last = page.at(-1);
  return {
    items: page.map(toMember),
    nextCursor: rows.length > query.limit && last ? encodeCursor({ id: last.id }) : null,
  };
}

export async function getMember(ctx: TenantAccess, id: string): Promise<Member> {
  return toMember(await db.withTenant(ctx, (tx) => loadInScope(tx, ctx, id)));
}

/** PATCH /members/{id}: role and/or teams. Nobody changes their own role; owner can't be granted (D-028). */
export async function updateMember(ctx: TenantAccess, id: string, patch: MemberPatch, meta: RequestMeta) {
  return lastOwnerGuard(
    db.withTenant(ctx, async (tx) => {
      const current = await loadInScope(tx, ctx, id);
      const base = auditBase(ctx, meta, id);

      if (patch.roleKey !== undefined && patch.roleKey !== current.role.key) {
        if (id === ctx.membershipId) throw AppError.forbidden("You can't change your own role.");
        if (patch.roleKey === "owner") {
          const message = "The owner role can't be given here.";
          throw AppError.invalid(message, [{ path: "roleKey", message }]);
        }
        await assertNotLastOwner(tx, current);
        const role = await tx.role.findFirst({ where: { tenantId: null, isSystem: true, key: patch.roleKey } });
        if (!role) throw AppError.internal("System role missing.");
        await tx.tenantUser.update({ where: { id }, data: { roleId: role.id } });
        await audit(tx, {
          ...base,
          action: "member.role_changed",
          metadata: { from: current.role.key, to: patch.roleKey },
        });
      }

      if (patch.teamIds !== undefined) {
        const wanted = [...new Set(patch.teamIds)];
        const have = current.teamMembers.map((t) => t.team.id);
        if (wanted.length > 0 && current.status !== "active") {
          const message = "Only active members can be in teams.";
          throw AppError.invalid(message, [{ path: "teamIds", message }]);
        }
        const found = await tx.team.findMany({ where: { id: { in: wanted } }, select: { id: true } });
        if (found.length !== wanted.length) {
          const message = "Choose teams of this business.";
          throw AppError.invalid(message, [{ path: "teamIds", message }]);
        }
        const removed = have.filter((t) => !wanted.includes(t));
        const added = wanted.filter((t) => !have.includes(t));
        if (removed.length > 0 || added.length > 0) {
          await tx.teamMember.deleteMany({ where: { tenantUserId: id, teamId: { in: removed } } });
          await tx.teamMember.createMany({
            data: added.map((teamId) => ({ tenantId: ctx.tenantId, teamId, tenantUserId: id })),
          });
          await audit(tx, { ...base, action: "member.teams_changed", metadata: { added, removed } });
        }
      }

      return toMember(await loadInScope(tx, ctx, id));
    }),
  );
}

/**
 * POST /members/{id}/deactivate (docs/04 §2.6, D-028). One transaction: status, team rows removed (so no
 * manager flag survives), fixed-user lead sources pointing at them switched to none (D-026). Their sessions
 * stay valid for other businesses; requireTenant refuses this one on the next request.
 */
export async function deactivateMember(ctx: TenantAccess, id: string, meta: RequestMeta): Promise<Member> {
  // TODO(1.5): step-up MFA before this runs (docs/05 People).
  return lastOwnerGuard(
    db.withTenant(ctx, async (tx) => {
      const current = await loadInScope(tx, ctx, id);
      if (id === ctx.membershipId) throw AppError.forbidden("You can't deactivate yourself.");
      if (current.status !== "active") throw AppError.conflict("This member is already deactivated.");
      await assertNotLastOwner(tx, current);

      // TODO(Phase 3, docs/01 §5.5): move open leads and follow-ups to handoverUserId in this transaction.
      const openLeads = await tx.lead.count({
        where: { assignedUserId: id, status: { in: ["new", "pending"] }, archivedAt: null },
      });
      const openFollowUps = await tx.followUp.count({
        where: { assignedUserId: id, status: { in: ["scheduled", "reminder_sent"] } },
      });
      if (openLeads + openFollowUps > 0) throw AppError.conflict(HANDOVER_FIRST_MESSAGE);

      const now = new Date();
      await tx.tenantUser.update({
        where: { id },
        data: { status: "deactivated", deactivatedAt: now, deactivatedBy: ctx.userId },
      });
      const teams = await tx.teamMember.deleteMany({ where: { tenantUserId: id } });
      const sources = await tx.leadSource.updateMany({
        where: { autoAssignMode: "fixed_user", autoAssignUserId: id },
        data: { autoAssignMode: "none", autoAssignUserId: null, autoAssignTeamId: null },
      });
      await audit(tx, {
        ...auditBase(ctx, meta, id),
        action: "member.deactivated",
        metadata: { teamsLeft: teams.count, leadSourcesCleared: sources.count },
      });
      return toMember(await loadInScope(tx, ctx, id));
    }),
  );
}

/** POST /members/{id}/reactivate: back to active with the same role, no teams. */
export async function reactivateMember(ctx: TenantAccess, id: string, meta: RequestMeta): Promise<Member> {
  // TODO(billing): refuse with PLAN_LIMIT_REACHED when the plan's seat limit is full (docs/13).
  return db.withTenant(ctx, async (tx) => {
    const current = await loadInScope(tx, ctx, id);
    if (current.status !== "deactivated") throw AppError.conflict("This member is already active.");
    await tx.tenantUser.update({
      where: { id },
      data: { status: "active", deactivatedAt: null, deactivatedBy: null },
    });
    await audit(tx, { ...auditBase(ctx, meta, id), action: "member.reactivated" });
    return toMember(await loadInScope(tx, ctx, id));
  });
}
