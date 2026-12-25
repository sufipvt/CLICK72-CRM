import { audit } from "../../lib/audit";
import { decryptSecret, encryptSecret } from "../../lib/crypto";
import { db } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashPassword } from "../../lib/password";
import { uuidv7 } from "../../lib/time";
import { generateRecoveryCodes, generateTotpSecret, otpauthUri, verifyTotp } from "../../lib/totp";
import type { AuthContext } from "../../middleware/request-id";
import { mfaRequiredIn } from "../tenant/tenant.service";
import { queueAuthEmail } from "./auth-email.queue";
import {
  beforeCredentialCheck,
  checkPassword,
  codeAccepted,
  loadUser,
  type SecondFactor,
  type SecondFactorResult,
  verifySecondFactor,
  WRONG_CODE_MESSAGE,
  wrongCode,
} from "./credentials";
import { type RequestMeta, revokeOtherSessions, rotateSessionToken } from "./session.service";

// Two-step login and step-up (docs/04 §2.5, D-029). Secrets and recovery codes leave the server only in the
// one response that creates them; logs and audit rows never hold them.

const auditMeta = (meta: RequestMeta) => ({ ip: meta.ip, userAgent: meta.userAgent, requestId: meta.requestId });

function userAudit(auth: Pick<AuthContext, "userId" | "sessionId">, meta: RequestMeta, action: string) {
  return {
    tenantId: null,
    actorType: "user" as const,
    actorUserId: auth.userId,
    action,
    entityType: "user",
    entityId: auth.userId,
    ...auditMeta(meta),
  };
}

const notice = (userId: string, template: "mfa_enabled" | "mfa_disabled") =>
  queueAuthEmail({ kind: "notice", userId, noticeId: uuidv7(), template });

/** Argon2 hashes of fresh codes, made outside any transaction (slow). */
async function newRecoveryCodes(): Promise<{ codes: string[]; hashes: string[] }> {
  const codes = generateRecoveryCodes();
  return { codes, hashes: await Promise.all(codes.map((code) => hashPassword(code))) };
}

/**
 * POST /me/mfa/setup. Needs the current password, so a stolen session alone can't attach an authenticator.
 * Stores a new secret, encrypted, as *pending*: `mfa_secret` set while `mfa_enabled_at` is NULL. Login looks
 * only at `mfa_enabled_at`, so a pending secret changes nothing until /enable. Calling again replaces it.
 */
export async function setupMfa(auth: AuthContext, password: string, meta: RequestMeta) {
  const user = await loadUser(auth.userId);
  if (user.mfaEnabledAt) throw AppError.conflict("Two-step login is already on.");
  await checkPassword(user, password, "password", meta);

  const secret = generateTotpSecret();
  await db.asIdentity(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: user.id, mfaEnabledAt: null },
      data: { mfaSecret: encryptSecret(secret), mfaLastStep: null },
    });
    if (count === 0) throw AppError.conflict("Two-step login is already on.");
    await audit(tx, userAudit(auth, meta, "auth.mfa_setup_started"));
  });
  return { otpauthUri: otpauthUri(user.email, secret), secret };
}

/**
 * POST /me/mfa/enable. A code from the pending secret turns MFA on: 10 recovery codes (hashes stored, codes
 * returned once), every other session ended, this one marked verified and given a new token.
 */
export async function enableMfa(auth: AuthContext, code: string, meta: RequestMeta) {
  const user = await loadUser(auth.userId);
  if (user.mfaEnabledAt) throw AppError.conflict("Two-step login is already on.");
  if (!user.mfaSecret) throw AppError.conflict("Start the setup again: there is no authenticator waiting.");
  await beforeCredentialCheck(user, meta);

  const step = verifyTotp(decryptSecret(user.mfaSecret), code);
  // Not counted toward the lock: the person already proved their password at setup and this is their own new secret.
  if (step === null) throw AppError.invalid(WRONG_CODE_MESSAGE, [{ path: "code", message: WRONG_CODE_MESSAGE }]);

  const { codes, hashes } = await newRecoveryCodes();
  const now = new Date();
  const rawToken = await db.asIdentity(async (tx) => {
    const { count } = await tx.user.updateMany({
      where: { id: user.id, mfaEnabledAt: null, mfaSecret: user.mfaSecret },
      data: { mfaEnabledAt: now, mfaLastStep: BigInt(step), mfaRecoveryCodes: hashes },
    });
    if (count === 0) throw AppError.conflict("Two-step login changed meanwhile. Reload and try again.");
    const revoked = await revokeOtherSessions(tx, user.id, auth.sessionId, "mfa_enabled", now);
    // Verified now, or the next request would see "MFA on, session not verified" and ask for a code.
    const token = await rotateSessionToken(tx, auth.sessionId, { mfaVerifiedAt: now, mfaFailedCount: 0 });
    await audit(tx, { ...userAudit(auth, meta, "auth.mfa_enabled"), metadata: { sessionsRevoked: revoked } });
    return token;
  });
  await notice(user.id, "mfa_enabled");
  return { rawToken, recoveryCodes: codes };
}

/** A second factor from a session, counted on failure. */
async function proveSecondFactor(auth: AuthContext, input: SecondFactor, meta: RequestMeta) {
  const user = await loadUser(auth.userId);
  await beforeCredentialCheck(user, meta);
  const result = await verifySecondFactor(user, input);
  if (!result) return wrongCode(user, auth.sessionId, meta);
  await codeAccepted(user, meta);
  return { user, result };
}

/** POST /auth/mfa: the code step after the password. New token, session verified. */
export async function verifyLoginCode(
  auth: AuthContext,
  input: SecondFactor,
  meta: RequestMeta,
): Promise<{ rawToken: string } & Pick<SecondFactorResult, "recoveryCodesLeft">> {
  if (!auth.mfaPending) throw AppError.conflict("This session has already passed two-step login.");
  const { result } = await proveSecondFactor(auth, input, meta);
  const now = new Date();
  const rawToken = await db.asIdentity(async (tx) => {
    const token = await rotateSessionToken(tx, auth.sessionId, { mfaVerifiedAt: now, mfaFailedCount: 0 });
    await audit(tx, {
      ...userAudit(auth, meta, "auth.mfa_verified"),
      entityType: "session",
      entityId: auth.sessionId,
      metadata: { method: result.method },
    });
    return token;
  });
  return { rawToken, recoveryCodesLeft: result.recoveryCodesLeft };
}

export type StepUpInput = SecondFactor | { password: string };

/**
 * POST /me/step-up (docs/04 §2.5). MFA users send a code or a recovery code (someone who lost their phone can
 * still turn MFA off or get new codes); users without MFA send their password. Sets step_up_at, new token.
 */
export async function stepUp(auth: AuthContext, input: StepUpInput, meta: RequestMeta) {
  let method: string;
  let recoveryCodesLeft: number | null = null;
  if (auth.mfaEnabled) {
    if ("password" in input) {
      const message = "Enter a code from your authenticator app or a recovery code.";
      throw AppError.invalid(message, [{ path: "code", message }]);
    }
    const { result } = await proveSecondFactor(auth, input, meta);
    method = result.method;
    recoveryCodesLeft = result.recoveryCodesLeft;
  } else {
    if (!("password" in input)) {
      const message = "Enter your password.";
      throw AppError.invalid(message, [{ path: "password", message }]);
    }
    await checkPassword(await loadUser(auth.userId), input.password, "password", meta);
    method = "password";
  }

  const now = new Date();
  const rawToken = await db.asIdentity(async (tx) => {
    const token = await rotateSessionToken(tx, auth.sessionId, { stepUpAt: now, mfaFailedCount: 0 });
    await audit(tx, {
      ...userAudit(auth, meta, "auth.step_up"),
      entityType: "session",
      entityId: auth.sessionId,
      metadata: { method },
    });
    return token;
  });
  return { rawToken, recoveryCodesLeft };
}

/** The first active business the user belongs to that requires MFA, by name, or null. */
async function businessRequiringMfa(userId: string): Promise<string | null> {
  const memberships = await db.asIdentity(
    (tx) => tx.tenantUser.findMany({ where: { userId, status: "active" }, select: { tenantId: true } }),
    { userId },
  );
  for (const { tenantId } of memberships) {
    const tenant = await db.withTenant({ tenantId, userId }, (tx) =>
      tx.tenant.findUnique({ where: { id: tenantId }, select: { name: true, status: true, settings: true } }),
    );
    if (tenant && tenant.status !== "closed" && mfaRequiredIn(tenant.settings)) return tenant.name;
  }
  return null;
}

/** POST /me/mfa/disable (step-up). Refused while a business the user works in requires MFA. */
export async function disableMfa(auth: AuthContext, meta: RequestMeta): Promise<void> {
  if (!auth.mfaEnabled) throw AppError.conflict("Two-step login is already off.");
  const required = await businessRequiringMfa(auth.userId);
  if (required) throw AppError.conflict(`${required} requires two-step login.`);

  await db.asIdentity(async (tx) => {
    await tx.user.update({
      where: { id: auth.userId },
      data: { mfaSecret: null, mfaEnabledAt: null, mfaRecoveryCodes: [], mfaLastStep: null },
    });
    await audit(tx, userAudit(auth, meta, "auth.mfa_disabled"));
  });
  await notice(auth.userId, "mfa_disabled");
}

/** POST /me/mfa/recovery-codes (step-up). A new set of 10; the old ones stop working. Shown once. */
export async function regenerateRecoveryCodes(auth: AuthContext, meta: RequestMeta): Promise<string[]> {
  if (!auth.mfaEnabled) throw AppError.conflict("Turn on two-step login first.");
  const { codes, hashes } = await newRecoveryCodes();
  await db.asIdentity(async (tx) => {
    await tx.user.update({ where: { id: auth.userId }, data: { mfaRecoveryCodes: hashes } });
    await audit(tx, userAudit(auth, meta, "auth.mfa_recovery_codes_regenerated"));
  });
  return codes;
}
