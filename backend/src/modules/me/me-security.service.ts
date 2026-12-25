import { audit } from "../../lib/audit";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashPassword, passwordProblem } from "../../lib/password";
import { uuidv7 } from "../../lib/time";
import type { AuthContext } from "../../middleware/request-id";
import { queueAuthEmail } from "../auth/auth-email.queue";
import { checkPassword, loadUser } from "../auth/credentials";
import {
  coarseIp,
  type RequestMeta,
  revokeOtherSessions,
  revokeSession,
  rotateSessionToken,
} from "../auth/session.service";

// Password change, sessions and name (step 1.5, D-029). The user acts on their own rows only.

const auditBase = (auth: AuthContext, meta: RequestMeta, action: string) => ({
  tenantId: null,
  actorType: "user" as const,
  actorUserId: auth.userId,
  action,
  entityType: "user",
  entityId: auth.userId,
  ip: meta.ip,
  userAgent: meta.userAgent,
  requestId: meta.requestId,
});

/**
 * POST /me/password. Current password checked (a wrong one counts toward the login limits), new one against
 * the policy; other sessions ended, this one gets a new token; "password changed" email.
 */
export async function changePassword(
  auth: AuthContext,
  input: { currentPassword: string; newPassword: string },
  meta: RequestMeta,
): Promise<string> {
  const user = await loadUser(auth.userId);
  await checkPassword(user, input.currentPassword, "currentPassword", meta);
  const problem = passwordProblem(input.newPassword, user.email);
  if (problem) throw AppError.invalid(problem, [{ path: "newPassword", message: problem }]);
  // Argon2 is slow; hash outside the transaction so it holds no connection meanwhile.
  const passwordHash = await hashPassword(input.newPassword);

  const now = new Date();
  const rawToken = await db.asIdentity(async (tx) => {
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: now } });
    const revoked = await revokeOtherSessions(tx, user.id, auth.sessionId, "password_changed", now);
    const token = await rotateSessionToken(tx, auth.sessionId);
    await audit(tx, { ...auditBase(auth, meta, "auth.password_changed"), metadata: { sessionsRevoked: revoked } });
    return token;
  });
  await queueAuthEmail({ kind: "notice", userId: user.id, noticeId: uuidv7(), template: "password_changed" });
  return rawToken;
}

/** GET /me/sessions: live sessions only, most recently used first. */
export async function listSessions(auth: AuthContext) {
  const now = new Date();
  const rows = await db.asIdentity((tx) =>
    tx.session.findMany({
      where: { userId: auth.userId, revokedAt: null, idleExpiresAt: { gt: now }, absoluteExpiresAt: { gt: now } },
      orderBy: [{ lastSeenAt: "desc" }, { id: "desc" }],
      select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true, ip: true },
    }),
  );
  return {
    items: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      lastSeenAt: row.lastSeenAt.toISOString(),
      userAgent: row.userAgent,
      ip: coarseIp(row.ip),
      current: row.id === auth.sessionId,
    })),
    nextCursor: null,
  };
}

/** DELETE /me/sessions/{id}. Own open sessions only; anyone else's id, or an ended one → 404. */
export async function endSession(auth: AuthContext, sessionId: string, meta: RequestMeta): Promise<void> {
  const now = new Date();
  await db.asIdentity(async (tx) => {
    const own = await tx.session.findFirst({ where: { id: sessionId, userId: auth.userId }, select: { id: true } });
    if (!own || !(await revokeSession(tx, sessionId, "signed_out", now))) throw AppError.notFound();
    await audit(tx, { ...auditBase(auth, meta, "auth.session_ended"), entityType: "session", entityId: sessionId });
  });
}

/** POST /me/sessions/sign-out-others. */
export async function signOutOthers(auth: AuthContext, meta: RequestMeta): Promise<number> {
  return db.asIdentity(async (tx) => {
    const count = await revokeOtherSessions(tx, auth.userId, auth.sessionId, "signed_out", new Date());
    await audit(tx, { ...auditBase(auth, meta, "auth.sessions_signed_out"), metadata: { count } });
    return count;
  });
}

/** PATCH /me. Only the name; phone stays per business. */
export async function updateMyName(auth: AuthContext, name: string, meta: RequestMeta): Promise<void> {
  await db.asIdentity(async (tx) => {
    await tx.user.update({ where: { id: auth.userId }, data: { name } });
    await audit(tx, { ...auditBase(auth, meta, "user.updated"), metadata: { changed: ["name"] } });
  });
}
