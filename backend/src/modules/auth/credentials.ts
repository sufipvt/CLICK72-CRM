import { decryptSecret } from "../../lib/crypto";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashEmail, hashIp, hashSessionToken } from "../../lib/hash";
import { verifyPassword } from "../../lib/password";
import { normaliseRecoveryCode, verifyTotp } from "../../lib/totp";
import { lockedError, recordAuthFailure } from "./auth.service";
import { checkBeforeAttempt, clearFailures } from "./login-limits";
import { type RequestMeta, revokeSession } from "./session.service";

// Checking a password or a second factor for a signed-in user (step 1.5, D-029). Every wrong answer feeds the
// same account counters and lock as a wrong password at login (recordAuthFailure).

export const WRONG_PASSWORD_MESSAGE = "That password is not right.";
export const WRONG_CODE_MESSAGE = "That code didn't work. Check it and try again.";
export const MFA_FAILURES_MESSAGE = "Too many wrong codes. Please sign in again.";
/** docs/04 §2.5: wrong codes on one session before it is ended. */
export const MFA_FAILURES_PER_SESSION = 5;

export interface CredentialUser {
  id: string;
  email: string;
  name: string;
  status: string;
  passwordHash: string;
  lockedUntil: Date | null;
  mfaSecret: string | null;
  mfaEnabledAt: Date | null;
  mfaRecoveryCodes: string[];
}

export async function loadUser(userId: string): Promise<CredentialUser> {
  const user = await db.asIdentity((tx) =>
    tx.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        name: true,
        status: true,
        passwordHash: true,
        lockedUntil: true,
        mfaSecret: true,
        mfaEnabledAt: true,
        mfaRecoveryCodes: true,
      },
    }),
  );
  // The session check just found this user; gone now means it was removed mid-request.
  if (!user) throw AppError.unauthenticated();
  return user;
}

/** The login limits (per IP, per account+IP) and the account lock, before any credential is checked. */
export async function beforeCredentialCheck(user: CredentialUser, meta: RequestMeta): Promise<void> {
  await checkBeforeAttempt(hashEmail(user.email), hashIp(meta.ip ?? "unknown"));
  const now = new Date();
  if (user.lockedUntil && user.lockedUntil > now) throw lockedError(user.lockedUntil, now);
}

/** The current password, for setup, step-up without MFA and password change. Wrong → counted, 422 on `field`. */
export async function checkPassword(
  user: CredentialUser,
  password: string,
  field: string,
  meta: RequestMeta,
): Promise<void> {
  await beforeCredentialCheck(user, meta);
  if (await verifyPassword(password, user.passwordHash)) return;
  await recordAuthFailure({
    user,
    email: user.email,
    reason: "wrong_password",
    meta,
    action: "auth.password_check_failed",
  });
  throw AppError.invalid(WRONG_PASSWORD_MESSAGE, [{ path: field, message: WRONG_PASSWORD_MESSAGE }]);
}

/**
 * How a recovery code is stored: peppered HMAC (hex), like session tokens. The codes are 50 random bits, not
 * passwords, so a slow hash adds nothing and an exact lookup needs no loop (D-029).
 */
export function hashRecoveryCode(code: string): string {
  return Buffer.from(hashSessionToken(normaliseRecoveryCode(code))).toString("hex");
}

export type SecondFactor = { code: string } | { recoveryCode: string };

export interface SecondFactorResult {
  method: "code" | "recovery_code";
  /** Recovery codes left after this one was used up; null when a TOTP code was used. */
  recoveryCodesLeft: number | null;
}

/**
 * A TOTP code or a recovery code for a user with MFA on. Returns how it passed, or null when it did not.
 * Both are used up atomically, so the same code sent twice at once passes once (replay protection, D-029).
 */
export async function verifySecondFactor(
  user: CredentialUser,
  input: SecondFactor,
  now = new Date(),
): Promise<SecondFactorResult | null> {
  if (!user.mfaEnabledAt || !user.mfaSecret) return null;

  if ("code" in input) {
    const step = verifyTotp(decryptSecret(user.mfaSecret), input.code, now);
    if (step === null) return null;
    const { count } = await db.asIdentity((tx) =>
      tx.user.updateMany({
        where: { id: user.id, OR: [{ mfaLastStep: null }, { mfaLastStep: { lt: BigInt(step) } }] },
        data: { mfaLastStep: BigInt(step) },
      }),
    );
    return count > 0 ? { method: "code", recoveryCodesLeft: null } : null;
  }

  const hash = hashRecoveryCode(input.recoveryCode);
  // Found and removed in one statement, so the same code (or two codes) used at the same moment can't both pass.
  const rows = await db.asIdentity(
    (tx) => tx.$queryRaw<{ left: number }[]>`
      UPDATE users SET mfa_recovery_codes = array_remove(mfa_recovery_codes, ${hash})
      WHERE id = ${user.id}::uuid AND ${hash} = ANY(mfa_recovery_codes)
      RETURNING cardinality(mfa_recovery_codes) AS left`,
  );
  const left = rows[0]?.left;
  return left === undefined ? null : { method: "recovery_code", recoveryCodesLeft: Number(left) };
}

/**
 * A wrong code on a session (D-029): one more on `sessions.mfa_failed_count` (atomic increment, the value that
 * comes back decides), counted toward the account lock, then 422. The 5th ends the session → 401.
 */
export async function wrongCode(user: CredentialUser, sessionId: string, meta: RequestMeta): Promise<never> {
  const now = new Date();
  const revoked = await db.asIdentity(async (tx) => {
    const { mfaFailedCount } = await tx.session.update({
      where: { id: sessionId },
      data: { mfaFailedCount: { increment: 1 } },
      select: { mfaFailedCount: true },
    });
    if (mfaFailedCount < MFA_FAILURES_PER_SESSION) return false;
    return revokeSession(tx, sessionId, "mfa_failures", now);
  });
  await recordAuthFailure({ user, email: user.email, reason: "wrong_code", meta, action: "auth.mfa_failed" });
  if (revoked) throw AppError.unauthenticated(MFA_FAILURES_MESSAGE);
  throw AppError.invalid(WRONG_CODE_MESSAGE, [{ path: "code", message: WRONG_CODE_MESSAGE }]);
}

/** A right code clears the account's failure counters, like a right password at login for a user without MFA. */
export async function codeAccepted(user: CredentialUser, meta: RequestMeta): Promise<void> {
  await db.asIdentity((tx) => tx.user.update({ where: { id: user.id }, data: { failedLoginCount: 0 } }));
  await clearFailures(hashEmail(user.email), hashIp(meta.ip ?? "unknown"));
}
