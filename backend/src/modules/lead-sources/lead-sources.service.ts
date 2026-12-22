import type { AutoAssignMode } from "@click72/shared";
import { audit } from "../../lib/audit";
import { conflictOnDuplicate, db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { uuidv7 } from "../../lib/time";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import type { LeadSource, LeadSourceCreate, LeadSourcePatch } from "./lead-sources.schemas";

const SELECT = {
  id: true,
  name: true,
  type: true,
  status: true,
  autoAssignMode: true,
  autoAssignTeamId: true,
  autoAssignUserId: true,
} as const;
const DUPLICATE_MESSAGE = "A lead source with this name already exists.";

type Row = { [K in keyof typeof SELECT]: K extends "autoAssignTeamId" | "autoAssignUserId" ? string | null : string };

function toDto(row: Row): LeadSource {
  return row as LeadSource; // the columns have CHECK constraints for the same values as the enums
}

async function assertNameFree(tx: TxClient, name: string, exceptId?: string): Promise<void> {
  const clash = await tx.leadSource.findFirst({
    where: { name: { equals: name, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw AppError.conflict(DUPLICATE_MESSAGE);
}

interface AutoAssign {
  autoAssignMode: AutoAssignMode;
  autoAssignTeamId: string | null;
  autoAssignUserId: string | null;
}

/**
 * The auto-assign target must belong to this business: read through withTenant, so RLS hides any other
 * business's team or member and it reads as missing. The composite FKs are the backstop (D-026).
 * round_robin keeps only the team, fixed_user only the member, none clears both.
 */
async function resolveAutoAssign(tx: TxClient, wanted: AutoAssign): Promise<AutoAssign> {
  if (wanted.autoAssignMode === "round_robin") {
    const team = wanted.autoAssignTeamId
      ? await tx.team.findUnique({ where: { id: wanted.autoAssignTeamId }, select: { id: true } })
      : null;
    if (!team) {
      throw AppError.invalid("Choose a team for round robin.", [
        { path: "autoAssignTeamId", message: "Choose a team of this business." },
      ]);
    }
    return { autoAssignMode: "round_robin", autoAssignTeamId: team.id, autoAssignUserId: null };
  }
  if (wanted.autoAssignMode === "fixed_user") {
    const member = wanted.autoAssignUserId
      ? await tx.tenantUser.findUnique({ where: { id: wanted.autoAssignUserId }, select: { id: true, status: true } })
      : null;
    if (member?.status !== "active") {
      throw AppError.invalid("Choose who gets these leads.", [
        { path: "autoAssignUserId", message: "Choose an active member of this business." },
      ]);
    }
    return { autoAssignMode: "fixed_user", autoAssignTeamId: null, autoAssignUserId: member.id };
  }
  return { autoAssignMode: "none", autoAssignTeamId: null, autoAssignUserId: null };
}

// shortcut: returns every row with nextCursor null; a business has a handful. Page it if one ever has hundreds.
export async function listLeadSources(ctx: TenantAccess): Promise<LeadSource[]> {
  const rows = await db.withTenant(ctx, (tx) => tx.leadSource.findMany({ select: SELECT, orderBy: { name: "asc" } }));
  return rows.map(toDto);
}

export async function createLeadSource(
  ctx: TenantAccess,
  input: LeadSourceCreate,
  idempotencyKey: string | undefined,
  meta: RequestMeta,
): Promise<{ status: number; body: LeadSource }> {
  return conflictOnDuplicate(
    db.withTenant(ctx, (tx) =>
      runWithIdempotency(tx, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        key: idempotencyKey,
        requestPayload: { route: "lead-sources.create", input },
        execute: async () => {
          await assertNameFree(tx, input.name);
          const assign = await resolveAutoAssign(tx, {
            autoAssignMode: input.autoAssignMode ?? "none",
            autoAssignTeamId: input.autoAssignTeamId ?? null,
            autoAssignUserId: input.autoAssignUserId ?? null,
          });
          const row = await tx.leadSource.create({
            data: {
              id: uuidv7(),
              tenantId: ctx.tenantId,
              name: input.name,
              type: input.type,
              status: input.status ?? "active",
              ...assign,
            },
            select: SELECT,
          });
          await audit(tx, {
            tenantId: ctx.tenantId,
            actorType: "user",
            actorUserId: ctx.userId,
            action: "lead_source.created",
            entityType: "lead_source",
            entityId: row.id,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { name: row.name, type: row.type, autoAssignMode: row.autoAssignMode },
          });
          return toDto(row);
        },
      }),
    ),
    DUPLICATE_MESSAGE,
  );
}

export async function updateLeadSource(
  ctx: TenantAccess,
  id: string,
  patch: LeadSourcePatch,
  meta: RequestMeta,
): Promise<LeadSource> {
  return conflictOnDuplicate(
    db.withTenant(ctx, async (tx) => {
      const current = await tx.leadSource.findUnique({ where: { id }, select: SELECT });
      if (!current) throw AppError.notFound();

      const changed = Object.keys(patch)
        .filter((k) => patch[k as keyof LeadSourcePatch] !== undefined)
        .sort();
      if (changed.length === 0) return toDto(current);
      if (patch.name !== undefined) await assertNameFree(tx, patch.name, id);

      const assign = await resolveAutoAssign(tx, {
        autoAssignMode: (patch.autoAssignMode ?? current.autoAssignMode) as AutoAssignMode,
        autoAssignTeamId: patch.autoAssignTeamId !== undefined ? patch.autoAssignTeamId : current.autoAssignTeamId,
        autoAssignUserId: patch.autoAssignUserId !== undefined ? patch.autoAssignUserId : current.autoAssignUserId,
      });
      const row = await tx.leadSource.update({
        where: { id },
        data: { name: patch.name, type: patch.type, status: patch.status, ...assign },
        select: SELECT,
      });
      await audit(tx, {
        tenantId: ctx.tenantId,
        actorType: "user",
        actorUserId: ctx.userId,
        action: "lead_source.updated",
        entityType: "lead_source",
        entityId: id,
        ip: meta.ip,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
        metadata: { changed },
      });
      return toDto(row);
    }),
    DUPLICATE_MESSAGE,
  );
}
