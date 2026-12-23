import { isIP } from "node:net";
import type { Context } from "hono";
import { env } from "../../config/env";
import { clientIp } from "../../lib/client-ip";
import { db, type TxClient } from "../../lib/db";
import { hashSessionToken, randomTokenBase64Url } from "../../lib/hash";
import { addDays, addHours, uuidv7 } from "../../lib/time";

// docs/04 §2.2: idle 12 h sliding, absolute 7 days; last_seen_at written at most once per 5 minutes.
export const SESSION_IDLE_MS = env.SESSION_IDLE_HOURS * 3_600_000;
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60_000;
const USER_AGENT_MAX = 512;

export type RevokeReason = "logout" | "replaced_by_login" | "password_reset";

export interface RequestMeta {
  /** A valid IP address, or null when the socket address is unknown (inet column). */
  ip: string | null;
  userAgent: string | null;
  requestId: string;
}

export function requestMeta(c: Context, requestId: string): RequestMeta {
  const ip = clientIp(c);
  const userAgent = c.req.header("user-agent")?.trim().slice(0, USER_AGENT_MAX) || null;
  return { ip: isIP(ip) ? ip : null, userAgent, requestId };
}

export interface NewSession {
  sessionId: string;
  /** Goes into the cookie and nowhere else: not the database, a response body or a log. */
  rawToken: string;
  absoluteExpiresAt: Date;
}

/** A new session on every login (rotation). Only the peppered hash of the token is stored. */
export async function createSession(
  tx: TxClient,
  input: { userId: string; mfaVerified: boolean; meta: RequestMeta; now: Date },
): Promise<NewSession> {
  const rawToken = randomTokenBase64Url(32);
  const sessionId = uuidv7();
  const absoluteExpiresAt = addDays(input.now, env.SESSION_MAX_DAYS);
  await tx.session.create({
    data: {
      id: sessionId,
      userId: input.userId,
      tokenHash: hashSessionToken(rawToken),
      createdAt: input.now,
      lastSeenAt: input.now,
      idleExpiresAt: minDate(addHours(input.now, env.SESSION_IDLE_HOURS), absoluteExpiresAt),
      absoluteExpiresAt,
      ip: input.meta.ip,
      userAgent: input.meta.userAgent,
      mfaVerifiedAt: input.mfaVerified ? input.now : null,
    },
  });
  return { sessionId, rawToken, absoluteExpiresAt };
}

export interface LiveSession {
  sessionId: string;
  userId: string;
  mfaPending: boolean;
}

/**
 * Finds the live session for a cookie token, or null when it is unknown, revoked, idle- or absolute-expired,
 * or its user is not active. Slides the idle expiry, writing at most once per SESSION_TOUCH_INTERVAL_MS.
 */
export async function findLiveSession(rawToken: string, now = new Date()): Promise<LiveSession | null> {
  return db.asIdentity(async (tx) => {
    const session = await tx.session.findUnique({
      where: { tokenHash: hashSessionToken(rawToken) },
      include: { user: { select: { status: true, mfaEnabledAt: true } } },
    });
    if (!session) return null;
    if (session.revokedAt !== null) return null;
    if (session.idleExpiresAt <= now || session.absoluteExpiresAt <= now) return null;
    if (session.user.status !== "active") return null;

    if (now.getTime() - session.lastSeenAt.getTime() >= SESSION_TOUCH_INTERVAL_MS) {
      await tx.session.update({
        where: { id: session.id },
        data: {
          lastSeenAt: now,
          idleExpiresAt: minDate(new Date(now.getTime() + SESSION_IDLE_MS), session.absoluteExpiresAt),
        },
      });
    }

    return {
      sessionId: session.id,
      userId: session.userId,
      mfaPending: session.user.mfaEnabledAt !== null && session.mfaVerifiedAt === null,
    };
  });
}

/** Revokes one session if it is still open. Returns whether a row changed. */
export async function revokeSession(tx: TxClient, sessionId: string, reason: RevokeReason, now: Date) {
  const { count } = await tx.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: now, revokeReason: reason },
  });
  return count > 0;
}

/** Revokes the session a cookie token points at, if it is still open (re-login on the same browser). */
export async function revokeSessionByToken(tx: TxClient, rawToken: string, reason: RevokeReason, now: Date) {
  const { count } = await tx.session.updateMany({
    where: { tokenHash: hashSessionToken(rawToken), revokedAt: null },
    data: { revokedAt: now, revokeReason: reason },
  });
  return count > 0;
}

function minDate(a: Date, b: Date): Date {
  return a.getTime() <= b.getTime() ? a : b;
}
