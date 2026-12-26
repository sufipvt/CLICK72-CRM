import { db, type TxClient } from "../../lib/db";
import { hashSessionToken, randomTokenBase64Url } from "../../lib/hash";
import { addHours, addMinutes, uuidv7 } from "../../lib/time";
import type { StaffContext } from "../../middleware/request-id";
import { minDate, type RequestMeta } from "../auth/session.service";

// Staff sessions (docs/04 §2.2 and §4, D-030). Only `platform_sessions`: a customer token is never looked up here.

/** A session still waiting for its code. */
export const STAFF_PENDING_MINUTES = 10;
export const STAFF_IDLE_MINUTES = 30;
export const STAFF_MAX_HOURS = 12;
export const STAFF_TOUCH_INTERVAL_MS = 60_000;

type StaffRevokeReason = "logout" | "replaced_by_login" | "mfa_failures";

/** A session waiting for its code. The short absolute expiry caps the idle one, so activity can't stretch it. */
export async function createPendingStaffSession(
  tx: TxClient,
  input: { adminId: string; meta: RequestMeta; now: Date },
): Promise<{ sessionId: string; rawToken: string }> {
  const rawToken = randomTokenBase64Url(32);
  const sessionId = uuidv7();
  const expiresAt = minDate(addMinutes(input.now, STAFF_PENDING_MINUTES), addHours(input.now, STAFF_MAX_HOURS));
  await tx.platformSession.create({
    data: {
      id: sessionId,
      platformAdminId: input.adminId,
      tokenHash: hashSessionToken(rawToken),
      createdAt: input.now,
      lastSeenAt: input.now,
      idleExpiresAt: minDate(addMinutes(input.now, STAFF_IDLE_MINUTES), expiresAt),
      absoluteExpiresAt: expiresAt,
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
    },
  });
  return { sessionId, rawToken };
}

/** The code was right: a new token on the same row, and the full 12 h counted from the login. */
export async function activateStaffSession(
  tx: TxClient,
  session: { id: string; createdAt: Date },
  now: Date,
): Promise<{ rawToken: string; absoluteExpiresAt: Date }> {
  const rawToken = randomTokenBase64Url(32);
  const absoluteExpiresAt = addHours(session.createdAt, STAFF_MAX_HOURS);
  await tx.platformSession.update({
    where: { id: session.id },
    data: {
      tokenHash: hashSessionToken(rawToken),
      mfaVerifiedAt: now,
      mfaFailedCount: 0,
      lastSeenAt: now,
      idleExpiresAt: minDate(addMinutes(now, STAFF_IDLE_MINUTES), absoluteExpiresAt),
      absoluteExpiresAt,
    },
  });
  return { rawToken, absoluteExpiresAt };
}

/** The staff member behind an admin cookie, or null when the session is unknown or over, or they are not active. */
export async function findLiveStaffSession(rawToken: string, now = new Date()): Promise<StaffContext | null> {
  return db.asPlatform(async (tx) => {
    const session = await tx.platformSession.findUnique({
      where: { tokenHash: hashSessionToken(rawToken) },
      include: { platformAdmin: { select: { email: true, name: true, role: true, status: true } } },
    });
    if (!session || session.revokedAt !== null) return null;
    if (session.idleExpiresAt <= now || session.absoluteExpiresAt <= now) return null;
    const { status, ...admin } = session.platformAdmin;
    if (status !== "active") return null;

    if (now.getTime() - session.lastSeenAt.getTime() >= STAFF_TOUCH_INTERVAL_MS) {
      await tx.platformSession.update({
        where: { id: session.id },
        data: {
          lastSeenAt: now,
          idleExpiresAt: minDate(addMinutes(now, STAFF_IDLE_MINUTES), session.absoluteExpiresAt),
        },
      });
    }
    return {
      ...admin,
      adminId: session.platformAdminId,
      sessionId: session.id,
      mfaPending: session.mfaVerifiedAt === null,
    };
  });
}

/** Ends one open session, found by id or by the browser's old token. */
export async function revokeStaffSession(
  tx: TxClient,
  which: { id: string } | { rawToken: string },
  reason: StaffRevokeReason,
  now: Date,
): Promise<void> {
  await tx.platformSession.updateMany({
    where: { revokedAt: null, ...("id" in which ? { id: which.id } : { tokenHash: hashSessionToken(which.rawToken) }) },
    data: { revokedAt: now, revokeReason: reason },
  });
}
