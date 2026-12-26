import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { readSessionCookie } from "../lib/cookies";
import { AppError } from "../lib/errors";
import { findLiveStaffSession } from "../modules/platform-auth/platform-session.service";
import type { AppVariables, StaffContext } from "./request-id";

/**
 * The staff counterpart of requireAuth (D-030). Reads only the admin cookie and only `platform_sessions`, so a
 * customer session can never pass. `allowMfaPending` is for staff logout and the code step.
 */
export function requireStaff(opts: { allowMfaPending?: boolean } = {}) {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    const token = readSessionCookie(c, "admin");
    if (!token) throw AppError.unauthenticated();

    const staff = await findLiveStaffSession(token);
    if (!staff) throw AppError.unauthenticated("Your session has ended. Please sign in again.");
    if (staff.mfaPending && !opts.allowMfaPending) throw AppError.mfaRequired();

    c.set("staff", staff);
    await next();
  });
}

/** The staff member on a route behind `requireStaff`. Throws if a route forgot the marker. */
export function staffOf(c: Context<{ Variables: AppVariables }>): StaffContext {
  const staff = c.get("staff");
  if (!staff) throw AppError.unauthenticated();
  return staff;
}
