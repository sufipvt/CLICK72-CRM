import { audit } from "../../lib/audit";
import { conflictOnDuplicate, db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { uuidv7 } from "../../lib/time";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import type { Team, TeamMembersPut } from "./teams.schemas";

// Teams (step 1.4, D-028). Names are unique per business (UNIQUE(tenant_id, name), any case checked here).

const DUPLICATE_MESSAGE = "A team with this name already exists.";
const SELECT = { id: true, name: true, _count: { select: { members: true } } } as const;

type Row = { id: string; name: string; _count: { members: number } };
const toTeam = (row: Row): Team => ({ id: row.id, name: row.name, memberCount: row._count.members });

function auditBase(ctx: TenantAccess, meta: RequestMeta, id: string) {
  return {
    tenantId: ctx.tenantId,
    actorType: "user" as const,
    actorUserId: ctx.userId,
    entityType: "team",
    entityId: id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  };
}

async function assertNameFree(tx: TxClient, name: string, exceptId?: string): Promise<void> {
  const clash = await tx.team.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw AppError.conflict(DUPLICATE_MESSAGE);
}

async function load(tx: TxClient, id: string): Promise<Team> {
  const row = await tx.team.findUnique({ where: { id }, select: SELECT });
  if (!row) throw AppError.notFound();
  return toTeam(row);
}

// shortcut: every team, nextCursor null; a business has a handful. Page it if one ever has hundreds.
export async function listTeams(ctx: TenantAccess): Promise<Team[]> {
  const rows = await db.withTenant(ctx, (tx) => tx.team.findMany({ select: SELECT, orderBy: { name: "asc" } }));
  return rows.map(toTeam);
}

export async function createTeam(
  ctx: TenantAccess,
  name: string,
  idempotencyKey: string | undefined,
  meta: RequestMeta,
): Promise<{ status: number; body: Team }> {
  return conflictOnDuplicate(
    db.withTenant(ctx, (tx) =>
      runWithIdempotency(tx, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        key: idempotencyKey,
        requestPayload: { route: "teams.create", name },
        execute: async () => {
          await assertNameFree(tx, name);
          const id = uuidv7();
          await tx.team.create({ data: { id, tenantId: ctx.tenantId, name } });
          await audit(tx, { ...auditBase(ctx, meta, id), action: "team.created", metadata: { name } });
          return load(tx, id);
        },
      }),
    ),
    DUPLICATE_MESSAGE,
  );
}

export async function renameTeam(ctx: TenantAccess, id: string, name: string, meta: RequestMeta): Promise<Team> {
  return conflictOnDuplicate(
    db.withTenant(ctx, async (tx) => {
      const current = await load(tx, id);
      if (current.name === name) return current;
      await assertNameFree(tx, name, id);
      await tx.team.update({ where: { id }, data: { name } });
      await audit(tx, { ...auditBase(ctx, meta, id), action: "team.renamed", metadata: { name } });
      return load(tx, id);
    }),
    DUPLICATE_MESSAGE,
  );
}

/** PUT /teams/{id}/members: replaces the list in one transaction. Every id must be an active member here. */
export async function replaceTeamMembers(
  ctx: TenantAccess,
  id: string,
  input: TeamMembersPut,
  meta: RequestMeta,
): Promise<Team> {
  return db.withTenant(ctx, async (tx) => {
    await load(tx, id);
    const ids = input.members.map((m) => m.membershipId);
    const active = new Set(
      (await tx.tenantUser.findMany({ where: { id: { in: ids }, status: "active" }, select: { id: true } })).map(
        (m) => m.id,
      ),
    );
    const fields = input.members.flatMap((m, i) =>
      active.has(m.membershipId)
        ? []
        : [{ path: `members.${i}.membershipId`, message: "Choose an active member of this business." }],
    );
    if (new Set(ids).size !== ids.length) fields.push({ path: "members", message: "Each member only once." });
    if (fields.length > 0) throw AppError.invalid("Some of these people can't be added to the team.", fields);

    await tx.teamMember.deleteMany({ where: { teamId: id } });
    await tx.teamMember.createMany({
      data: input.members.map((m) => ({
        tenantId: ctx.tenantId,
        teamId: id,
        tenantUserId: m.membershipId,
        isManager: m.isManager,
      })),
    });
    await audit(tx, {
      ...auditBase(ctx, meta, id),
      action: "team.members_replaced",
      metadata: { members: ids.length, managers: input.members.filter((m) => m.isManager).length },
    });
    return load(tx, id);
  });
}
