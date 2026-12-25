import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { readSessionCookie } from "../lib/cookies";
import { AppError } from "../lib/errors";
import { findLiveSession } from "../modules/auth/session.service";
import type { AppVariables, AuthContext } from "./request-id";

/**
 * docs/04 §3 questions 1 and 2: is there a live session, and is the account active?
 * Every request reads Postgres; there is no in-process cache yet (D-024; docs/04 §2.6 allows one later).
 *
 * `allowMfaPending` lets a session that still waits for its MFA code through: logout (so someone stuck on the
 * code screen can cancel) and `/auth/mfa`.
 */
export function requireAuth(opts: { allowMfaPending?: boolean } = {}) {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    const token = readSessionCookie(c);
    if (!token) throw AppError.unauthenticated();

    const session = await findLiveSession(token);
    if (!session) throw AppError.unauthenticated("Your session has ended. Please sign in again.");
    if (session.mfaPending && !opts.allowMfaPending) throw AppError.mfaRequired();

    c.set("auth", session);
    await next();
  });
}

/** docs/04 §2.5 (D-029): how long one proof covers step-up routes. */
export const STEP_UP_WINDOW_MS = 5 * 60_000;

/**
 * After requireAuth (and requireTenant / requirePermission on business routes): passes only when this session
 * proved itself via POST /me/step-up within STEP_UP_WINDOW_MS. Otherwise 401 MFA_REQUIRED with fields.stepUp.
 */
export function requireStepUp() {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    const { stepUpAt } = authOf(c);
    if (!stepUpAt || Date.now() - stepUpAt.getTime() > STEP_UP_WINDOW_MS) throw AppError.stepUpRequired();
    await next();
  });
}

/** The caller on a route behind `requireAuth`. Throws if a route forgot the marker, so it never fails open. */
export function authOf(c: Context<{ Variables: AppVariables }>): AuthContext {
  const auth = c.get("auth");
  if (!auth) throw AppError.unauthenticated();
  return auth;
}
