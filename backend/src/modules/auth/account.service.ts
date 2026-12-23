import { Prisma } from "../../generated/prisma";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { hashEmail, hashIp, hashSessionToken, randomTokenBase64Url } from "../../lib/hash";
import { hashPassword, passwordProblem } from "../../lib/password";
import { addHours, addMinutes, uuidv7 } from "../../lib/time";
import { createBusinessWithDefaults } from "../tenant/create-business";
import { isCountryCode, normaliseTimeZone } from "../tenant/tenant.schemas";
import { checkAccountLimits } from "./account-limits";
import { queueAuthEmail, sealToken } from "./auth-email.queue";
import { clearFailures } from "./login-limits";
import type { RequestMeta } from "./session.service";

// Sign-up, email verification and password reset (docs/04 §2.4, D-027). Emails are only queued here, after
// the transaction commits; the worker sends them.

export const CHECK_INBOX_MESSAGE = "Check your inbox to continue.";
export const BAD_LINK_MESSAGE = "This link has expired or was already used.";

const VERIFY_TTL_HOURS = 24;
const RESET_TTL_MINUTES = 30;

/**
 * Register, forgot-password and resend-verification do real work for a known email and almost none for an
 * unknown one. They all take at least this long (plus jitter) so the response time reveals nothing.
 * shortcut: a fixed floor; if production's known-email path is ever slower than this, raise it.
 */
export const RESPONSE_FLOOR_MS = 600;
const RESPONSE_JITTER_MS = 100;

async function withResponseFloor<T>(fn: () => Promise<T>): Promise<T> {
  const start = performance.now();
  try {
    return await fn();
  } finally {
    const wait = RESPONSE_FLOOR_MS + Math.random() * RESPONSE_JITTER_MS - (performance.now() - start);
    if (wait > 0) await Bun.sleep(wait);
  }
}

const badLink = () => AppError.invalid(BAD_LINK_MESSAGE, [{ path: "token", message: BAD_LINK_MESSAGE }]);

function assertPasswordOk(password: string, email: string): void {
  const problem = passwordProblem(password, email);
  if (problem) throw AppError.invalid(problem, [{ path: "password", message: problem }]);
}

/** 32 random bytes for the link; only the peppered hash is stored (same HMAC as session tokens). */
function newToken(): { raw: string; hash: Uint8Array<ArrayBuffer> } {
  const raw = randomTokenBase64Url(32);
  return { raw, hash: hashSessionToken(raw) };
}

const ipHashOf = (meta: RequestMeta) => hashIp(meta.ip ?? "unknown");

function auditMeta(meta: RequestMeta) {
  return { ip: meta.ip, userAgent: meta.userAgent, requestId: meta.requestId };
}

// ---------------------------------------------------------------- register

export interface RegisterInput {
  name: string;
  email: string;
  password: string;
  businessName: string;
  timezone?: string;
  country?: string;
}

/**
 * POST /auth/register. New email: one transaction creates the user (unverified), the business with every
 * default, the owner membership, a 24 h verification token and audit rows; then the verify email is queued.
 * Known email: nothing is created and its owner gets a "someone tried to sign up" email. Same reply either way.
 * No session: the person signs in afterwards (unverified sign-in is allowed, D-024).
 */
export async function register(input: RegisterInput, meta: RequestMeta): Promise<void> {
  return withResponseFloor(async () => {
    const email = input.email;
    const emailHash = hashEmail(email);
    await checkAccountLimits("register", ipHashOf(meta), emailHash);
    assertPasswordOk(input.password, email);

    const timezone = (input.timezone && normaliseTimeZone(input.timezone)) || "Asia/Kolkata";
    const country = input.country && isCountryCode(input.country.toUpperCase()) ? input.country.toUpperCase() : "IN";
    // Hash before the lookup, so both branches pay for Argon2.
    const passwordHash = await hashPassword(input.password);

    const existing = await db.asIdentity((tx) => tx.user.findUnique({ where: { email }, select: { id: true } }));
    if (existing) return notifyExistingSignup(existing.id, emailHash, meta);

    const userId = uuidv7();
    const tenantId = uuidv7();
    const token = newToken();
    const verificationId = uuidv7();
    const now = new Date();

    try {
      await db.withTenant({ tenantId, userId }, async (tx) => {
        await tx.user.create({ data: { id: userId, email, name: input.name, passwordHash } });
        await createBusinessWithDefaults(tx, {
          tenantId,
          name: input.businessName,
          timezone,
          defaultCountry: country,
          members: [{ id: uuidv7(), userId, role: "owner" }],
          now,
        });
        await tx.emailVerification.create({
          data: {
            id: verificationId,
            userId,
            tokenHash: token.hash,
            expiresAt: addHours(now, VERIFY_TTL_HOURS),
            requestedIp: meta.ip,
          },
        });
        const common = { tenantId, actorType: "user" as const, actorUserId: userId, ...auditMeta(meta) };
        await audit(tx, { ...common, action: "tenant.created", entityType: "tenant", entityId: tenantId });
        await audit(tx, { ...common, action: "auth.register", entityType: "user", entityId: userId });
      });
    } catch (err) {
      // Two sign-ups with the same email at once: the second one is a known email.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        const winner = await db.asIdentity((tx) => tx.user.findUnique({ where: { email }, select: { id: true } }));
        if (winner) return notifyExistingSignup(winner.id, emailHash, meta);
      }
      throw err;
    }

    await queueAuthEmail({ kind: "verify", tokenId: verificationId, token: sealToken(token.raw) });
  });
}

async function notifyExistingSignup(userId: string, emailHash: string, meta: RequestMeta): Promise<void> {
  await db.asIdentity((tx) =>
    audit(tx, {
      tenantId: null,
      actorType: "user",
      actorUserId: null,
      action: "auth.register_existing",
      entityType: "user",
      entityId: userId,
      ...auditMeta(meta),
      metadata: { emailHash },
    }),
  );
  await queueAuthEmail({ kind: "signup_exists", userId, noticeId: uuidv7() });
}

// ---------------------------------------------------------------- verification

/** POST /auth/verify-email. Single use, 24 h. Wrong, expired, used, or user not active → the same 422. */
export async function verifyEmail(rawToken: string, meta: RequestMeta): Promise<void> {
  await checkAccountLimits("verifyEmail", ipHashOf(meta));
  const now = new Date();
  await db.asIdentity(async (tx) => {
    const row = await tx.emailVerification.findUnique({
      where: { tokenHash: hashSessionToken(rawToken) },
      include: { user: { select: { status: true, emailVerifiedAt: true } } },
    });
    if (row?.user.status !== "active") throw badLink();
    // The WHERE re-checks the state, so two clicks at once verify once.
    const { count } = await tx.emailVerification.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (count === 0) throw badLink();
    if (!row.user.emailVerifiedAt) {
      await tx.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: now } });
    }
    await audit(tx, {
      tenantId: null,
      actorType: "user",
      actorUserId: row.userId,
      action: "auth.email_verified",
      entityType: "user",
      entityId: row.userId,
      ...auditMeta(meta),
    });
  });
}

/** POST /auth/resend-verification. Sends only for an active, unverified user; older links stop working. */
export async function resendVerification(email: string, meta: RequestMeta): Promise<void> {
  return withResponseFloor(async () => {
    await checkAccountLimits("resendVerification", ipHashOf(meta), hashEmail(email));
    const user = await db.asIdentity((tx) => tx.user.findUnique({ where: { email } }));
    if (user?.status !== "active" || user.emailVerifiedAt) return;

    const token = newToken();
    const id = uuidv7();
    const now = new Date();
    await db.asIdentity(async (tx) => {
      await tx.emailVerification.updateMany({ where: { userId: user.id, usedAt: null }, data: { usedAt: now } });
      await tx.emailVerification.create({
        data: {
          id,
          userId: user.id,
          tokenHash: token.hash,
          expiresAt: addHours(now, VERIFY_TTL_HOURS),
          requestedIp: meta.ip,
        },
      });
      await audit(tx, {
        tenantId: null,
        actorType: "user",
        actorUserId: user.id,
        action: "auth.verification_resent",
        entityType: "user",
        entityId: user.id,
        ...auditMeta(meta),
      });
    });
    await queueAuthEmail({ kind: "verify", tokenId: id, token: sealToken(token.raw) });
  });
}

// ---------------------------------------------------------------- password reset

/**
 * A new 30-minute reset token; every older unused one stops working. Used by forgot-password and by the
 * login lock (auth.service.ts). Returns what the caller queues after its transaction commits.
 */
export async function issueResetToken(
  tx: TxClient,
  userId: string,
  ip: string | null,
  now: Date,
): Promise<{ tokenId: string; sealedToken: string }> {
  const token = newToken();
  const tokenId = uuidv7();
  await tx.passwordReset.updateMany({ where: { userId, usedAt: null }, data: { usedAt: now } });
  await tx.passwordReset.create({
    data: {
      id: tokenId,
      userId,
      tokenHash: token.hash,
      expiresAt: addMinutes(now, RESET_TTL_MINUTES),
      requestedIp: ip,
    },
  });
  return { tokenId, sealedToken: sealToken(token.raw) };
}

/** POST /auth/forgot-password. Same 202 and timing for every email; a token only for an active user. */
export async function forgotPassword(email: string, meta: RequestMeta): Promise<void> {
  return withResponseFloor(async () => {
    await checkAccountLimits("forgotPassword", ipHashOf(meta), hashEmail(email));
    const user = await db.asIdentity((tx) =>
      tx.user.findUnique({ where: { email }, select: { id: true, status: true } }),
    );
    if (user?.status !== "active") return;

    const issued = await db.asIdentity(async (tx) => {
      const result = await issueResetToken(tx, user.id, meta.ip, new Date());
      await audit(tx, {
        tenantId: null,
        actorType: "user",
        actorUserId: user.id,
        action: "auth.password_reset_requested",
        entityType: "user",
        entityId: user.id,
        ...auditMeta(meta),
      });
      return result;
    });
    await queueAuthEmail({ kind: "reset", tokenId: issued.tokenId, token: issued.sealedToken });
  });
}

/**
 * POST /auth/reset-password. Wrong, expired or used token, or a user who is not active → the same 422.
 * Sets the new password, ends every session, clears the lock, and emails "your password was changed".
 * Never signs the person in.
 */
export async function resetPassword(input: { token: string; password: string }, meta: RequestMeta): Promise<void> {
  await checkAccountLimits("resetPassword", ipHashOf(meta));
  const now = new Date();
  const row = await db.asIdentity((tx) =>
    tx.passwordReset.findUnique({
      where: { tokenHash: hashSessionToken(input.token) },
      include: { user: { select: { email: true, status: true } } },
    }),
  );
  if (!row || row.usedAt || row.expiresAt <= now || row.user.status !== "active") throw badLink();
  assertPasswordOk(input.password, row.user.email);
  // Argon2 is slow; hash outside the transaction so it holds no connection meanwhile.
  const passwordHash = await hashPassword(input.password);

  await db.asIdentity(async (tx) => {
    // Re-checked in the WHERE, so the same link used twice at once changes the password once.
    const { count } = await tx.passwordReset.updateMany({
      where: { id: row.id, usedAt: null, expiresAt: { gt: now } },
      data: { usedAt: now },
    });
    if (count === 0) throw badLink();
    await tx.passwordReset.updateMany({ where: { userId: row.userId, usedAt: null }, data: { usedAt: now } });
    await tx.user.update({
      where: { id: row.userId },
      data: { passwordHash, passwordChangedAt: now, lockedUntil: null, failedLoginCount: 0 },
    });
    const revoked = await tx.session.updateMany({
      where: { userId: row.userId, revokedAt: null },
      data: { revokedAt: now, revokeReason: "password_reset" },
    });
    await audit(tx, {
      tenantId: null,
      actorType: "user",
      actorUserId: row.userId,
      action: "auth.password_reset",
      entityType: "user",
      entityId: row.userId,
      ...auditMeta(meta),
      metadata: { sessionsRevoked: revoked.count },
    });
  });

  await clearFailures(hashEmail(row.user.email), ipHashOf(meta));
  await queueAuthEmail({ kind: "password_changed", tokenId: row.id });
}
