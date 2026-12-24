import { Prisma } from "../../generated/prisma";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashIp, hashSessionToken } from "../../lib/hash";
import { hashPassword, passwordProblem } from "../../lib/password";
import { uuidv7 } from "../../lib/time";
import { BAD_LINK_MESSAGE } from "../auth/account.service";
import { checkAccountLimits } from "../auth/account-limits";
import {
  createSession,
  findLiveSession,
  type NewSession,
  type RequestMeta,
  revokeSessionByToken,
} from "../auth/session.service";
import type { InvitationAccept } from "./invitations.schemas";

// Public side of invitations (step 1.4, D-028): look up a token, accept it. The caller may have no session.

const badLink = () => AppError.invalid(BAD_LINK_MESSAGE, [{ path: "token", message: BAD_LINK_MESSAGE }]);

/** "j•••@example.com": enough to tell which account to sign in with, without spelling out the address. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf("@");
  return `${email.slice(0, Math.min(1, at))}•••${email.slice(at)}`;
}

interface OpenInvite {
  id: string;
  tenantId: string;
  email: string;
  roleId: string;
  teamId: string | null;
  businessName: string;
  roleName: string;
}

/**
 * Finds an open invitation by its raw token. Step 1 reads only tenant_id, through the narrow
 * invitations_token_select policy (no tenant set, app.invite_token_hash = the hash). Step 2 reads the rest
 * inside withTenant. Wrong, expired, accepted, revoked, or the business closed → the same 422.
 */
async function findOpenInvite(rawToken: string, now: Date): Promise<OpenInvite> {
  const tokenHash = hashSessionToken(rawToken);
  const hex = Buffer.from(tokenHash).toString("hex");
  const found = await db.asIdentity(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${hex}, true)`;
    return tx.invitation.findUnique({ where: { tokenHash }, select: { tenantId: true } });
  });
  if (!found) throw badLink();

  const invite = await db.withTenant({ tenantId: found.tenantId }, async (tx) => {
    const row = await tx.invitation.findUnique({
      where: { tokenHash },
      select: {
        id: true,
        email: true,
        roleId: true,
        teamId: true,
        expiresAt: true,
        acceptedAt: true,
        revokedAt: true,
        role: { select: { name: true } },
        tenant: { select: { name: true, status: true } },
      },
    });
    if (!row || row.acceptedAt || row.revokedAt || row.expiresAt <= now || row.tenant.status === "closed") return null;
    return row;
  });
  if (!invite) throw badLink();
  return {
    id: invite.id,
    tenantId: found.tenantId,
    email: invite.email,
    roleId: invite.roleId,
    teamId: invite.teamId,
    businessName: invite.tenant.name,
    roleName: invite.role.name,
  };
}

const userByEmail = (email: string) =>
  db.asIdentity((tx) => tx.user.findUnique({ where: { email }, select: { id: true, status: true } }));

/** POST /auth/invitations/lookup: what the accept page shows before anything is decided. */
export async function lookupInvitation(rawToken: string, meta: RequestMeta) {
  await checkAccountLimits("invitationLookup", hashIp(meta.ip ?? "unknown"));
  const invite = await findOpenInvite(rawToken, new Date());
  const user = await userByEmail(invite.email);
  return {
    businessName: invite.businessName,
    roleName: invite.roleName,
    email: invite.email,
    accountExists: user !== null,
  };
}

/**
 * The membership, the invite marked used, audit rows: inside the invite's business transaction. The WHERE
 * re-checks the invite is still open, so the same link used twice at once joins once.
 */
async function join(tx: TxClient, invite: OpenInvite, userId: string, meta: RequestMeta, now: Date): Promise<void> {
  const { count } = await tx.invitation.updateMany({
    where: { id: invite.id, acceptedAt: null, revokedAt: null, expiresAt: { gt: now } },
    data: { acceptedAt: now },
  });
  if (count === 0) throw badLink();
  const existing = await tx.tenantUser.findUnique({
    where: { tenantId_userId: { tenantId: invite.tenantId, userId } },
    select: { id: true },
  });
  if (existing) throw AppError.conflict("You are already a member of this business.");

  const membershipId = uuidv7();
  await tx.tenantUser.create({
    data: {
      id: membershipId,
      tenantId: invite.tenantId,
      userId,
      roleId: invite.roleId,
      status: "active",
      joinedAt: now,
    },
  });
  if (invite.teamId) {
    await tx.teamMember.create({
      data: { tenantId: invite.tenantId, teamId: invite.teamId, tenantUserId: membershipId },
    });
  }
  const common = {
    tenantId: invite.tenantId,
    actorType: "user" as const,
    actorUserId: userId,
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
  };
  await audit(tx, { ...common, action: "invitation.accepted", entityType: "invitation", entityId: invite.id });
  await audit(tx, { ...common, action: "member.joined", entityType: "member", entityId: membershipId });
}

export interface AcceptResult {
  tenantId: string;
  newAccount: boolean;
  /** Set only for a new account: the route writes the cookie. */
  session: NewSession | null;
}

/**
 * Existing account: the caller must be fully signed in as that very user, so a token can never attach a
 * business to a different signed-in person (D-028). Otherwise 401 naming the masked email to sign in as.
 */
async function acceptExisting(
  invite: OpenInvite,
  user: { id: string; status: string },
  cookieToken: string | undefined,
  meta: RequestMeta,
): Promise<AcceptResult> {
  if (user.status !== "active") throw badLink();
  const session = cookieToken ? await findLiveSession(cookieToken) : null;
  if (!session || session.mfaPending || session.userId !== user.id) {
    throw AppError.unauthenticated(`Sign in as ${maskEmail(invite.email)} to accept.`);
  }
  const now = new Date();
  await db.withTenant({ tenantId: invite.tenantId, userId: user.id }, (tx) => join(tx, invite, user.id, meta, now));
  return { tenantId: invite.tenantId, newAccount: false, session: null };
}

/**
 * POST /auth/invitations/accept. No account for the invited email: name + password make one, with the email
 * verified (the link proves it), then the membership, and the person is signed in. One transaction.
 */
export async function acceptInvitation(
  input: InvitationAccept,
  meta: RequestMeta,
  cookieToken: string | undefined,
): Promise<AcceptResult> {
  await checkAccountLimits("invitationAccept", hashIp(meta.ip ?? "unknown"));
  const invite = await findOpenInvite(input.token, new Date());
  const user = await userByEmail(invite.email);
  if (user) return acceptExisting(invite, user, cookieToken, meta);

  const fields = [
    ...(input.name ? [] : [{ path: "name", message: "Enter your name." }]),
    ...(input.password ? [] : [{ path: "password", message: "Choose a password." }]),
  ];
  if (!input.name || !input.password) throw AppError.invalid("Enter your name and choose a password.", fields);
  const problem = passwordProblem(input.password, invite.email);
  if (problem) throw AppError.invalid(problem, [{ path: "password", message: problem }]);
  // Argon2 is slow; hash outside the transaction so it holds no connection meanwhile.
  const passwordHash = await hashPassword(input.password);

  const userId = uuidv7();
  const now = new Date();
  try {
    const session = await db.withTenant({ tenantId: invite.tenantId, userId }, async (tx) => {
      await tx.user.create({
        data: {
          id: userId,
          email: invite.email,
          name: input.name as string,
          passwordHash,
          emailVerifiedAt: now,
          lastLoginAt: now,
        },
      });
      await join(tx, invite, userId, meta, now);
      if (cookieToken) await revokeSessionByToken(tx, cookieToken, "replaced_by_login", now);
      const created = await createSession(tx, { userId, mfaVerified: true, meta, now });
      await audit(tx, {
        tenantId: null,
        actorType: "user",
        actorUserId: userId,
        action: "auth.login",
        entityType: "session",
        entityId: created.sessionId,
        ip: meta.ip,
        userAgent: meta.userAgent,
        requestId: meta.requestId,
        metadata: { via: "invitation" },
      });
      return created;
    });
    return { tenantId: invite.tenantId, newAccount: true, session };
  } catch (err) {
    // The account appeared between lookup and accept (users.email is unique): it is now the existing-account case.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      const winner = await userByEmail(invite.email);
      if (winner) return acceptExisting(invite, winner, cookieToken, meta);
    }
    throw err;
  }
}
