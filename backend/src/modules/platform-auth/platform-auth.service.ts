import type { Prisma } from "../../generated/prisma";
import { decryptSecret } from "../../lib/crypto";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashEmail, hashIp } from "../../lib/hash";
import { DUMMY_PASSWORD_HASH, hashPassword, needsRehash, verifyPassword } from "../../lib/password";
import { addMinutes, uuidv7 } from "../../lib/time";
import { verifyTotp } from "../../lib/totp";
import type { StaffContext } from "../../middleware/request-id";
import { LOGIN_FAILED_MESSAGE, lockedError } from "../auth/auth.service";
import { MFA_FAILURES_MESSAGE, MFA_FAILURES_PER_SESSION, WRONG_CODE_MESSAGE } from "../auth/credentials";
import { LOGIN_LIMITS, loginLimiter } from "../auth/login-limits";
import type { RequestMeta } from "../auth/session.service";
import { activateStaffSession, createPendingStaffSession, revokeStaffSession } from "./platform-session.service";

// Click 72 staff sign-in (docs/04 §4, D-030). Same order and limits as customer login (auth.service.ts), on the
// platform tables and with its own Redis counters. Every event is written to platform_audit_logs in the
// transaction it belongs to.

export const PLATFORM_LOGIN_KEY_PREFIX = "rl:platform-login:";
/** No email goes out on a lock (staff have no reset link), so it is short and just runs out. */
export const STAFF_LOCK_MINUTES = 15;

const limiter = loginLimiter(PLATFORM_LOGIN_KEY_PREFIX);

type FailureReason = "unknown_email" | "wrong_password" | "inactive_admin" | "locked" | "wrong_code";

async function staffAudit(
  tx: TxClient,
  meta: RequestMeta,
  entry: { adminId: string | null; action: string; sessionId?: string; metadata?: Prisma.InputJsonObject },
): Promise<void> {
  await tx.platformAuditLog.create({
    data: {
      id: uuidv7(),
      platformAdminId: entry.adminId,
      action: entry.action,
      targetType: entry.sessionId ? "platform_session" : "platform_admin",
      targetId: entry.sessionId ?? entry.adminId,
      metadata: entry.metadata ?? {},
      ip: meta.ip,
      requestId: meta.requestId,
    },
  });
}

/** POST /platform/auth/login. The session it returns only works for the code step and logout, for 10 minutes. */
export async function staffLogin(
  input: { email: string; password: string },
  meta: RequestMeta,
  existingToken: string | undefined,
): Promise<string> {
  const email = input.email.trim().toLowerCase();
  const emailHash = hashEmail(email);
  await limiter.checkBeforeAttempt(emailHash, hashIp(meta.ip ?? "unknown"));

  const admin = await db.asPlatform((tx) => tx.platformAdmin.findUnique({ where: { email } }));
  const passwordOk = await verifyPassword(input.password, admin?.passwordHash ?? DUMMY_PASSWORD_HASH);

  if (!admin || !passwordOk || admin.status !== "active") {
    const reason = !admin ? "unknown_email" : !passwordOk ? "wrong_password" : "inactive_admin";
    await recordStaffFailure({ admin, email, reason, meta, action: "platform_auth.login_failed" });
    throw AppError.unauthenticated(LOGIN_FAILED_MESSAGE);
  }

  const now = new Date();
  if (admin.lockedUntil && admin.lockedUntil > now) {
    // Only after the right password, so a lock never tells a stranger that the email exists.
    await db.asPlatform((tx) =>
      staffAudit(tx, meta, {
        adminId: admin.id,
        action: "platform_auth.login_failed",
        metadata: { emailHash, reason: "locked" satisfies FailureReason },
      }),
    );
    throw lockedError(admin.lockedUntil, now);
  }

  const newHash = needsRehash(admin.passwordHash) ? await hashPassword(input.password) : null;
  return db.asPlatform(async (tx) => {
    if (existingToken) await revokeStaffSession(tx, { rawToken: existingToken }, "replaced_by_login", now);
    const session = await createPendingStaffSession(tx, { adminId: admin.id, meta, now });
    if (newHash) await tx.platformAdmin.update({ where: { id: admin.id }, data: { passwordHash: newHash } });
    // The failure counters stay: only a right code clears them, or signing in again would dodge the lock (D-029).
    await staffAudit(tx, meta, {
      adminId: admin.id,
      action: "platform_auth.login",
      sessionId: session.sessionId,
      metadata: { passwordRehashed: newHash !== null },
    });
    return session.rawToken;
  });
}

/** POST /platform/auth/mfa: the code after the password. New token, full session length, counters cleared. */
export async function verifyStaffCode(
  staff: StaffContext,
  code: string,
  meta: RequestMeta,
): Promise<{ rawToken: string; absoluteExpiresAt: Date }> {
  if (!staff.mfaPending) throw AppError.conflict("This session has already passed two-step login.");
  const emailHash = hashEmail(staff.email);
  const ipHash = hashIp(meta.ip ?? "unknown");
  await limiter.checkBeforeAttempt(emailHash, ipHash);

  const admin = await db.asPlatform((tx) => tx.platformAdmin.findUniqueOrThrow({ where: { id: staff.adminId } }));
  const now = new Date();
  if (admin.lockedUntil && admin.lockedUntil > now) throw lockedError(admin.lockedUntil, now);
  const step = verifyTotp(decryptSecret(admin.mfaSecret), code, now);

  const result = await db.asPlatform(async (tx) => {
    // The try is counted before its answer is used, so parallel guesses on one session get 5 tries in total.
    const [session] = await tx.platformSession.updateManyAndReturn({
      where: {
        id: staff.sessionId,
        revokedAt: null,
        mfaVerifiedAt: null,
        mfaFailedCount: { lt: MFA_FAILURES_PER_SESSION },
      },
      data: { mfaFailedCount: { increment: 1 } },
      select: { id: true, createdAt: true, mfaFailedCount: true },
    });
    if (!session) return { outcome: "ended" as const };
    const wrong = { outcome: "wrong" as const, tries: session.mfaFailedCount };
    if (step === null) return wrong;

    // Refuses a code already used (replay), and clears the failures in the same statement.
    const { count } = await tx.platformAdmin.updateMany({
      where: { id: admin.id, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: BigInt(step) } }] },
      data: { mfaLastStep: BigInt(step), failedLoginCount: 0, lockedUntil: null, lastLoginAt: now },
    });
    if (count === 0) return wrong;

    const active = await activateStaffSession(tx, session, now);
    await staffAudit(tx, meta, { adminId: admin.id, action: "platform_auth.mfa_verified", sessionId: session.id });
    return { outcome: "ok" as const, ...active };
  });

  if (result.outcome === "ended") throw AppError.unauthenticated("Your session has ended. Please sign in again.");
  if (result.outcome === "wrong") {
    const endSession = result.tries >= MFA_FAILURES_PER_SESSION ? staff.sessionId : undefined;
    await recordStaffFailure({
      admin,
      email: staff.email,
      reason: "wrong_code",
      meta,
      action: "platform_auth.mfa_failed",
      endSession,
    });
    if (endSession) throw AppError.unauthenticated(MFA_FAILURES_MESSAGE);
    throw AppError.invalid(WRONG_CODE_MESSAGE, [{ path: "code", message: WRONG_CODE_MESSAGE }]);
  }

  await limiter.clearFailures(emailHash, ipHash);
  return result;
}

/** POST /platform/auth/logout: ends this session only, also one still waiting for its code. */
export async function staffLogout(staff: StaffContext, meta: RequestMeta): Promise<void> {
  await db.asPlatform(async (tx) => {
    await revokeStaffSession(tx, { id: staff.sessionId }, "logout", new Date());
    await staffAudit(tx, meta, {
      adminId: staff.adminId,
      action: "platform_auth.logout",
      sessionId: staff.sessionId,
    });
  });
}

/** One wrong password or code: Redis counters, the Postgres count, maybe a lock, and the audit row. */
async function recordStaffFailure(input: {
  admin: { id: string; lockedUntil: Date | null } | null;
  email: string;
  reason: FailureReason;
  meta: RequestMeta;
  action: "platform_auth.login_failed" | "platform_auth.mfa_failed";
  /** The session to end, on its last allowed wrong code. */
  endSession?: string;
}): Promise<void> {
  const { admin, meta } = input;
  const emailHash = hashEmail(input.email);
  const redisFailures = await limiter.recordFailure(emailHash, hashIp(meta.ip ?? "unknown"));
  const now = new Date();
  await db.asPlatform(async (tx) => {
    if (input.endSession) await revokeStaffSession(tx, { id: input.endSession }, "mfa_failures", now);
    await staffAudit(tx, meta, {
      adminId: admin?.id ?? null,
      action: input.action,
      metadata: { emailHash, reason: input.reason, ...(input.endSession ? { sessionEnded: true } : {}) },
    });
    if (admin) await countFailure(tx, admin, redisFailures, meta, now);
  });
}

/** As for customers (auth.service.ts): Redis decides the lock, the Postgres count only when Redis is unreachable. */
async function countFailure(
  tx: TxClient,
  admin: { id: string; lockedUntil: Date | null },
  redisFailures: number | null,
  meta: RequestMeta,
  now: Date,
): Promise<void> {
  const { failedLoginCount } = await tx.platformAdmin.update({
    where: { id: admin.id },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });
  const alreadyLocked = admin.lockedUntil !== null && admin.lockedUntil > now;
  if (alreadyLocked || (redisFailures ?? failedLoginCount) < LOGIN_LIMITS.accountFailures.limit) return;

  const lockedUntil = addMinutes(now, STAFF_LOCK_MINUTES);
  await tx.platformAdmin.update({ where: { id: admin.id }, data: { lockedUntil, failedLoginCount: 0 } });
  await staffAudit(tx, meta, {
    adminId: admin.id,
    action: "platform_auth.locked",
    metadata: { lockedUntil: lockedUntil.toISOString(), counter: redisFailures === null ? "postgres" : "redis" },
  });
}
