import { audit } from "../../lib/audit";
import { conflictOnDuplicate, db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { uuidv7 } from "../../lib/time";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import type { LostReason, LostReasonCreate, LostReasonPatch } from "./lost-reasons.schemas";

const SELECT = {
  id: true,
  label: true,
  requiresNote: true,
  isActive: true,
  sortOrder: true,
  isSystemKey: true,
} as const;
const DUPLICATE_MESSAGE = "A lost reason with this name already exists.";

function toDto(row: { isSystemKey: string | null } & Omit<LostReason, "isSystemKey">): LostReason {
  return { ...row, isSystemKey: row.isSystemKey as LostReason["isSystemKey"] };
}

/** Case-insensitive, so "Budget issue" and "budget issue" can't both exist. The unique index is the backstop. */
async function assertLabelFree(tx: TxClient, label: string, exceptId?: string): Promise<void> {
  const clash = await tx.lostReason.findFirst({
    where: { label: { equals: label, mode: "insensitive" }, ...(exceptId ? { id: { not: exceptId } } : {}) },
    select: { id: true },
  });
  if (clash) throw AppError.conflict(DUPLICATE_MESSAGE);
}

// shortcut: returns every row with nextCursor null; a business has a handful. Page it if one ever has hundreds.
export async function listLostReasons(ctx: TenantAccess): Promise<LostReason[]> {
  const rows = await db.withTenant(ctx, (tx) =>
    tx.lostReason.findMany({ select: SELECT, orderBy: [{ sortOrder: "asc" }, { label: "asc" }] }),
  );
  return rows.map(toDto);
}

export async function createLostReason(
  ctx: TenantAccess,
  input: LostReasonCreate,
  idempotencyKey: string | undefined,
  meta: RequestMeta,
): Promise<{ status: number; body: LostReason }> {
  return conflictOnDuplicate(
    db.withTenant(ctx, (tx) =>
      runWithIdempotency(tx, {
        tenantId: ctx.tenantId,
        userId: ctx.userId,
        key: idempotencyKey,
        requestPayload: { route: "lost-reasons.create", input },
        execute: async () => {
          await assertLabelFree(tx, input.label);
          let sortOrder = input.sortOrder;
          if (sortOrder === undefined) {
            const last = await tx.lostReason.aggregate({ _max: { sortOrder: true } });
            sortOrder = (last._max.sortOrder ?? 0) + 1;
          }
          const row = await tx.lostReason.create({
            data: {
              id: uuidv7(),
              tenantId: ctx.tenantId,
              label: input.label,
              requiresNote: input.requiresNote ?? false,
              sortOrder,
            },
            select: SELECT,
          });
          await audit(tx, {
            tenantId: ctx.tenantId,
            actorType: "user",
            actorUserId: ctx.userId,
            action: "lost_reason.created",
            entityType: "lost_reason",
            entityId: row.id,
            ip: meta.ip,
            userAgent: meta.userAgent,
            requestId: meta.requestId,
            metadata: { label: row.label },
          });
          return toDto(row);
        },
      }),
    ),
    DUPLICATE_MESSAGE,
  );
}

export async function updateLostReason(
  ctx: TenantAccess,
  id: string,
  patch: LostReasonPatch,
  meta: RequestMeta,
): Promise<LostReason> {
  return conflictOnDuplicate(
    db.withTenant(ctx, async (tx) => {
      // RLS hides other businesses' rows, so a foreign id is simply not found.
      const current = await tx.lostReason.findUnique({ where: { id }, select: SELECT });
      if (!current) throw AppError.notFound();
      if (patch.isActive === false && current.isSystemKey !== null) {
        throw AppError.invalid("This reason can't be turned off.", [
          {
            path: "isActive",
            message:
              "This reason is used to work out the conversion rate, so it can't be turned off. You can rename it.",
          },
        ]);
      }
      if (patch.label !== undefined) await assertLabelFree(tx, patch.label, id);

      const changed = Object.keys(patch)
        .filter((k) => patch[k as keyof LostReasonPatch] !== undefined)
        .sort();
      if (changed.length === 0) return toDto(current);

      const row = await tx.lostReason.update({
        where: { id },
        data: {
          label: patch.label,
          requiresNote: patch.requiresNote,
          isActive: patch.isActive,
          sortOrder: patch.sortOrder,
        },
        select: SELECT,
      });
      await audit(tx, {
        tenantId: ctx.tenantId,
        actorType: "user",
        actorUserId: ctx.userId,
        action: "lost_reason.updated",
        entityType: "lost_reason",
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
