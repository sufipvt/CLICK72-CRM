import { INVITE_TTL_DAYS } from "@click72/shared";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hitWindow } from "../../lib/fixed-window";
import { hashEmail, hashSessionToken, randomTokenBase64Url } from "../../lib/hash";
import { runWithIdempotency } from "../../lib/idempotency";
import { logger } from "../../lib/logger";
import { addDays, uuidv7 } from "../../lib/time";
import type { TenantAccess } from "../../middleware/request-id";
import { queueAuthEmail, sealToken } from "../auth/auth-email.queue";
import type { RequestMeta } from "../auth/session.service";
import type { Invitation, InvitationCreate } from "./invitations.schemas";

// Invitations, the business side (step 1.4, D-028). Emails are queued after the transaction commits.

/** docs/04 §6: 50 invites (new or resent) per business per day. Fails open like every Redis limit (D-010). */
const INVITES_PER_DAY = 50;
export const INVITE_LIMIT_KEY_PREFIX = "rl:invite:tenant:";

async function checkInviteLimit(tenantId: string): Promise<void> {
  try {
    const { count, ttlMs } = await hitWindow(`${INVITE_LIMIT_KEY_PREFIX}${tenantId}`, 86_400_000);
    if (count > INVITES_PER_DAY) {
      throw AppError.rateLimited(ttlMs / 1000, "This business sent too many invitations today. Try again tomorrow.");
    }
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.warn({ err }, "Invite limit check failed open");
  }
}

const SELECT = {
  id: true,
  email: true,
  expiresAt: true,
  invitedBy: true,
  acceptedAt: true,
  revokedAt: true,
  roleId: true,
  teamId: true,
  role: { select: { key: true } },
  team: { select: { id: true, name: true } },
} as const;

type Row = {
  id: string;
  email: string;
  expiresAt: Date;
  invitedBy: string;
  acceptedAt: Date | null;
  revokedAt: Date | null;
  roleId: string;
  teamId: string | null;
  role: { key: string };
  team: { id: string; name: string } | null;
};

async function toDtos(tx: TxClient, rows: Row[]): Promise<Invitation[]> {
  const inviters = await tx.user.findMany({
    where: { id: { in: [...new Set(rows.map((r) => r.invitedBy))] } },
    select: { id: true, name: true },
  });
  const names = new Map(inviters.map((u) => [u.id, u.name]));
  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role.key as Invitation["role"],
    team: r.team,
    invitedByName: names.get(r.invitedBy) ?? null,
    expiresAt: r.expiresAt.toISOString(),
  }));
}

function auditBase(ctx: TenantAccess, meta: RequestMeta, id: string) {
  return {
    tenantId: ctx.tenantId,
    actorType: "user" as const,
    actorUserId: ctx.userId,
    entityType: "invitation",
    entityId: id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  };
}

interface Issued {
  id: string;
  sealedToken: string;
}

/**
 * New open invitation row with a fresh 32-byte token (only its peppered hash is stored, like session tokens).
 * Any other open invite for the same email is revoked first: the partial unique index allows one open invite.
 */
async function issue(
  tx: TxClient,
  ctx: TenantAccess,
  input: { email: string; roleId: string; teamId: string | null },
  now: Date,
): Promise<Issued & { replaced: number }> {
  const replaced = await tx.invitation.updateMany({
    where: { email: input.email, acceptedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const raw = randomTokenBase64Url(32);
  const id = uuidv7();
  await tx.invitation.create({
    data: {
      id,
      tenantId: ctx.tenantId,
      email: input.email,
      roleId: input.roleId,
      teamId: input.teamId,
      tokenHash: hashSessionToken(raw),
      invitedBy: ctx.userId,
      expiresAt: addDays(now, INVITE_TTL_DAYS),
    },
  });
  return { id, sealedToken: sealToken(raw), replaced: replaced.count };
}

async function queueInvite(ctx: TenantAccess, issued: Issued): Promise<void> {
  await queueAuthEmail({ kind: "invite", tenantId: ctx.tenantId, invitationId: issued.id, token: issued.sealedToken });
}

async function loadOne(tx: TxClient, id: string): Promise<Row> {
  const row = await tx.invitation.findUnique({ where: { id }, select: SELECT });
  if (!row) throw AppError.notFound();
  return row;
}

function assertOpen(row: Row): void {
  if (row.acceptedAt || row.revokedAt) throw AppError.conflict("This invitation was already accepted or revoked.");
}

/** POST /invitations. Owner can't be invited (D-028); an email that already has a membership → 409. */
export async function createInvitation(
  ctx: TenantAccess,
  input: InvitationCreate,
  idempotencyKey: string | undefined,
  meta: RequestMeta,
): Promise<{ status: number; body: Invitation }> {
  if (input.roleKey === "owner") {
    const message = "The owner role can't be given by invitation.";
    throw AppError.invalid(message, [{ path: "roleKey", message }]);
  }
  // TODO(billing): refuse with 422 PLAN_LIMIT_REACHED when the plan's seat limit is full (docs/13).
  await checkInviteLimit(ctx.tenantId);

  let issued: Issued | undefined;
  const result = await db.withTenant(ctx, (tx) =>
    runWithIdempotency(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      key: idempotencyKey,
      requestPayload: { route: "invitations.create", input },
      execute: async () => {
        const teamId = input.teamId ?? null;
        if (teamId && !(await tx.team.findUnique({ where: { id: teamId }, select: { id: true } }))) {
          const message = "Choose a team of this business.";
          throw AppError.invalid(message, [{ path: "teamId", message }]);
        }
        const member = await tx.tenantUser.findFirst({
          where: { user: { email: input.email } },
          select: { status: true },
        });
        if (member?.status === "active") throw AppError.conflict("This person is already a member of this business.");
        if (member) throw AppError.conflict("This person was deactivated. Reactivate them instead.");
        const role = await tx.role.findFirst({ where: { tenantId: null, isSystem: true, key: input.roleKey } });
        if (!role) throw AppError.internal("System role missing.");

        const done = await issue(tx, ctx, { email: input.email, roleId: role.id, teamId }, new Date());
        issued = done;
        await audit(tx, {
          ...auditBase(ctx, meta, done.id),
          action: "invitation.created",
          metadata: { emailHash: hashEmail(input.email), role: input.roleKey, teamId, replaced: done.replaced },
        });
        const [dto] = await toDtos(tx, [await loadOne(tx, done.id)]);
        return dto as Invitation;
      },
    }),
  );
  // A replay returns the stored body and queues nothing.
  if (issued) await queueInvite(ctx, issued);
  return result;
}

/** GET /invitations: open ones (not accepted, not revoked), expired included so they can be resent. */
export async function listInvitations(ctx: TenantAccess): Promise<Invitation[]> {
  return db.withTenant(ctx, async (tx) =>
    toDtos(
      tx,
      await tx.invitation.findMany({
        where: { acceptedAt: null, revokedAt: null },
        select: SELECT,
        orderBy: { id: "desc" },
      }),
    ),
  );
}

/** POST /invitations/{id}/resend: the old row is revoked (its link dies) and a new one is sent. */
export async function resendInvitation(ctx: TenantAccess, id: string, meta: RequestMeta): Promise<Invitation> {
  await checkInviteLimit(ctx.tenantId);
  const { dto, issued } = await db.withTenant(ctx, async (tx) => {
    const old = await loadOne(tx, id);
    assertOpen(old);
    const issued = await issue(tx, ctx, { email: old.email, roleId: old.roleId, teamId: old.teamId }, new Date());
    await audit(tx, { ...auditBase(ctx, meta, issued.id), action: "invitation.resent", metadata: { fromId: id } });
    const [dto] = await toDtos(tx, [await loadOne(tx, issued.id)]);
    return { dto: dto as Invitation, issued };
  });
  await queueInvite(ctx, issued);
  return dto;
}

export async function revokeInvitation(ctx: TenantAccess, id: string, meta: RequestMeta): Promise<void> {
  await db.withTenant(ctx, async (tx) => {
    assertOpen(await loadOne(tx, id));
    await tx.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
    await audit(tx, { ...auditBase(ctx, meta, id), action: "invitation.revoked" });
  });
}
