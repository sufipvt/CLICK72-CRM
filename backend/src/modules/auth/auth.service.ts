import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashEmail, hashIp } from "../../lib/hash";
import { DUMMY_PASSWORD_HASH, hashPassword, needsRehash, verifyPassword } from "../../lib/password";
import { issueResetToken } from "./account.service";
import { queueAuthEmail } from "./auth-email.queue";
import { checkBeforeAttempt, clearFailures, LOGIN_LIMITS, recordFailure } from "./login-limits";
import {
  createSession,
  type NewSession,
  type RequestMeta,
  revokeSession,
  revokeSessionByToken,
} from "./session.service";

/** docs/04 §2.3: one message for every failure, so a reply never says whether the email exists. */
export const LOGIN_FAILED_MESSAGE = "Email or password is incorrect.";
const loginFailed = () => new AppError(401, "UNAUTHENTICATED", LOGIN_FAILED_MESSAGE);

type FailureReason =
  | "unknown_email"
  | "wrong_password"
  | "inactive_user"
  | "locked"
  // Step 1.5 (D-029): a wrong MFA code or recovery code, at login or step-up.
  | "wrong_code";

/** Audit action per place a credential is checked; all of them feed the same account counters. */
type FailureAction = "auth.login_failed" | "auth.mfa_failed" | "auth.password_check_failed";

export interface LoginResult extends NewSession {
  mfaRequired: boolean;
}

/**
 * POST /auth/login (D-024). Order:
 * 1. IP and account+IP limits (Redis)  2. look up the user  3. verify the password, against a dummy hash
 * when there is no user  4. failure → counters, maybe lock, audit, generic 401  5. right password but locked
 * → 429 ACCOUNT_LOCKED (only now, so the lock never reveals that an email exists)  6. success → revoke the
 * browser's old session, new session, reset counters, audit, all in one transaction.
 */
export async function login(
  input: { email: string; password: string },
  meta: RequestMeta,
  existingToken: string | undefined,
): Promise<LoginResult> {
  const email = input.email.trim().toLowerCase();
  const emailHash = hashEmail(email);
  const ipHash = hashIp(meta.ip ?? "unknown");

  await checkBeforeAttempt(emailHash, ipHash);

  const user = await db.asIdentity((tx) => tx.user.findUnique({ where: { email } }));
  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_PASSWORD_HASH);
  const now = new Date();

  if (!user || !passwordOk || user.status !== "active") {
    const reason: FailureReason = !user ? "unknown_email" : !passwordOk ? "wrong_password" : "inactive_user";
    await recordAuthFailure({ user, email, reason, meta, action: "auth.login_failed" });
    throw loginFailed();
  }

  if (user.lockedUntil && user.lockedUntil > now) {
    await db.asIdentity((tx) =>
      auditFailure(tx, { userId: user.id, emailHash, reason: "locked", meta, action: "auth.login_failed" }),
    );
    throw lockedError(user.lockedUntil, now);
  }

  const mfaRequired = user.mfaEnabledAt !== null;
  // Argon2 is slow; hash outside the transaction so it holds no connection meanwhile.
  const newHash = needsRehash(user.passwordHash) ? await hashPassword(input.password) : null;

  const session = await db.asIdentity(async (tx) => {
    if (existingToken) await revokeSessionByToken(tx, existingToken, "replaced_by_login", now);
    const created = await createSession(tx, { userId: user.id, mfaVerified: !mfaRequired, meta, now });
    await tx.user.update({
      where: { id: user.id },
      data: {
        // With MFA on, only a right code resets the counters (credentials.ts codeAccepted); otherwise signing in
        // again after every few wrong codes would keep the account lock from ever being reached (D-029).
        ...(mfaRequired ? {} : { failedLoginCount: 0, lockedUntil: null }),
        lastLoginAt: now,
        ...(newHash ? { passwordHash: newHash } : {}),
      },
    });
    await audit(tx, {
      tenantId: null,
      actorType: "user",
      actorUserId: user.id,
      action: "auth.login",
      entityType: "session",
      entityId: created.sessionId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
      metadata: { mfaRequired, passwordRehashed: newHash !== null },
    });
    return created;
  });

  if (!mfaRequired) await clearFailures(emailHash, ipHash);
  return { ...session, mfaRequired };
}

export function lockedError(lockedUntil: Date, now: Date): AppError {
  return AppError.accountLocked(
    (lockedUntil.getTime() - now.getTime()) / 1000,
    "This account is locked after too many failed attempts. Try again later.",
  );
}

/**
 * One wrong credential, wherever it was checked (D-029): login, password change, MFA setup, MFA code at login or
 * step-up. Counts toward the account+IP and account limits (Redis) and the Postgres lock, audits, and emails the
 * reset link when this failure set a new lock. So codes or passwords can't be guessed across sessions.
 */
export async function recordAuthFailure(input: {
  user: { id: string; lockedUntil: Date | null; status: string } | null;
  email: string;
  reason: FailureReason;
  meta: RequestMeta;
  action: FailureAction;
}): Promise<void> {
  const { user, meta } = input;
  const emailHash = hashEmail(input.email);
  const accountFailures = await recordFailure(emailHash, hashIp(meta.ip ?? "unknown"));
  const now = new Date();
  const lockReset = await db.asIdentity(async (tx) => {
    const reset = user ? await countFailure(tx, user, accountFailures, meta, now) : null;
    await auditFailure(tx, { userId: user?.id ?? null, emailHash, reason: input.reason, meta, action: input.action });
    return reset;
  });
  // After commit (D-006): the lock email carries a reset link (docs/04 §2.3).
  if (lockReset) await queueAuthEmail({ kind: "locked", tokenId: lockReset.tokenId, token: lockReset.sealedToken });
}

/**
 * Postgres side of the account lock. `failed_login_count` always counts, but decides the lock only when
 * Redis was unreachable; it is reset on success and when a lock is set, so typos spread over months
 * never add up to a lock during a Redis outage. Returns the reset token to email when this failure set a new lock.
 */
async function countFailure(
  tx: TxClient,
  user: { id: string; lockedUntil: Date | null; status: string },
  redisAccountFailures: number | null,
  meta: RequestMeta,
  now: Date,
): Promise<{ tokenId: string; sealedToken: string } | null> {
  const updated = await tx.user.update({
    where: { id: user.id },
    data: { failedLoginCount: { increment: 1 } },
    select: { failedLoginCount: true },
  });

  const alreadyLocked = user.lockedUntil !== null && user.lockedUntil > now;
  const limit = LOGIN_LIMITS.accountFailures.limit;
  const reached = redisAccountFailures === null ? updated.failedLoginCount >= limit : redisAccountFailures >= limit;
  if (alreadyLocked || !reached) return null;

  const lockedUntil = new Date(now.getTime() + LOGIN_LIMITS.lockMs);
  await tx.user.update({ where: { id: user.id }, data: { lockedUntil, failedLoginCount: 0 } });
  await audit(tx, {
    tenantId: null,
    actorType: "system",
    actorUserId: user.id,
    action: "auth.locked",
    entityType: "user",
    entityId: user.id,
    ip: meta.ip,
    userAgent: meta.userAgent,
    requestId: meta.requestId,
    metadata: { lockedUntil: lockedUntil.toISOString(), counter: redisAccountFailures === null ? "postgres" : "redis" },
  });
  // A user who is not active can't reset a password, so they get no link and no email (D-027).
  return user.status === "active" ? issueResetToken(tx, user.id, meta.ip, now) : null;
}

async function auditFailure(
  tx: TxClient,
  entry: { userId: string | null; emailHash: string; reason: FailureReason; meta: RequestMeta; action: FailureAction },
) {
  await audit(tx, {
    tenantId: null,
    actorType: "user",
    actorUserId: entry.userId,
    action: entry.action,
    entityType: "user",
    entityId: entry.userId,
    ip: entry.meta.ip,
    userAgent: entry.meta.userAgent,
    requestId: entry.meta.requestId,
    metadata: { emailHash: entry.emailHash, reason: entry.reason },
  });
}

/** POST /auth/logout: ends this session only (also one still waiting for its MFA code). */
export async function logout(auth: { userId: string; sessionId: string }, meta: RequestMeta): Promise<void> {
  const now = new Date();
  await db.asIdentity(async (tx) => {
    await revokeSession(tx, auth.sessionId, "logout", now);
    await audit(tx, {
      tenantId: null,
      actorType: "user",
      actorUserId: auth.userId,
      action: "auth.logout",
      entityType: "session",
      entityId: auth.sessionId,
      ip: meta.ip,
      userAgent: meta.userAgent,
      requestId: meta.requestId,
    });
  });
}
