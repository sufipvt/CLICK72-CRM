import { PERMISSIONS, type PermissionKey } from "@click72/shared/permissions";
import { requirePermission } from "./permission";
import { requireStaff } from "./platform-session";
import { requireAuth, requireStepUp } from "./session";
import { requireTenant } from "./tenant";

/**
 * Every route says who may call it (docs/04 §3, deny by default). Spread one of these into `createRoute`:
 *
 *   createRoute({ ...access.session(), method: "get", path: "/api/v1/me", ... })
 *   createRoute({ ...access.permission("settings.manage"), method: "patch", path: "/api/v1/t/{tenantId}", ... })
 *
 * The marker goes into the OpenAPI document as `x-c72-access`, and the route-audit test fails for any
 * route without one. The middleware it carries does the actual check. Routes under `/api/v1/t/{tenantId}`
 * must use `member()` or `permission(key)`, and only they may (D-026). Routes under `/api/v1/platform` (Click 72
 * staff) must use `platform()` or `platformOrMfaPending()`, and only they may; login there is public (D-030).
 *
 * `{ stepUp: true }` (D-029) adds a fresh proof within 5 minutes (code, recovery code, or password without MFA)
 * after every other check, and appends "+step-up" to the marker so the route audit and the OpenAPI show it.
 */
export const ACCESS_FIELD = "x-c72-access";

export const ACCESS_LEVELS = [
  "public",
  "session",
  "session-or-mfa-pending",
  "member",
  "platform",
  "platform-or-mfa-pending",
] as const;
type BaseAccess = (typeof ACCESS_LEVELS)[number] | `permission:${PermissionKey}`;
export type AccessLevel = BaseAccess | `${BaseAccess}${typeof STEP_UP_SUFFIX}`;

export const STEP_UP_SUFFIX = "+step-up";
const STEP_UP_ALLOWED = new Set(["session", "member"]);

/** True for a marker this file can produce. */
export function isKnownAccess(value: unknown): value is AccessLevel {
  if (typeof value !== "string") return false;
  const stepUp = value.endsWith(STEP_UP_SUFFIX);
  const base = stepUp ? value.slice(0, -STEP_UP_SUFFIX.length) : value;
  const isPermission = base.startsWith("permission:") && (PERMISSIONS as readonly string[]).includes(base.slice(11));
  if (stepUp) return isPermission || STEP_UP_ALLOWED.has(base);
  return isPermission || (ACCESS_LEVELS as readonly string[]).includes(base);
}

/** Markers that need the business in the path. */
export function isTenantAccess(value: unknown): boolean {
  if (typeof value !== "string") return false;
  const base = value.endsWith(STEP_UP_SUFFIX) ? value.slice(0, -STEP_UP_SUFFIX.length) : value;
  return base === "member" || base.startsWith("permission:");
}

/** Markers for Click 72 staff routes. */
export function isPlatformAccess(value: unknown): boolean {
  return value === "platform" || value === "platform-or-mfa-pending";
}

interface AccessOptions {
  stepUp?: boolean;
}

export const access = {
  /** Anyone may call it. Say why in the route's description. */
  public: () => ({ [ACCESS_FIELD]: "public" as const }),
  /** A live, fully signed-in session (MFA passed when the user has it on). */
  session: (opts: AccessOptions = {}) => ({
    [ACCESS_FIELD]: opts.stepUp ? (`session${STEP_UP_SUFFIX}` as const) : ("session" as const),
    middleware: opts.stepUp ? [requireAuth(), requireStepUp()] : [requireAuth()],
  }),
  /** A live session, also one still waiting for its MFA code. Logout and `/auth/mfa` only. */
  sessionOrMfaPending: () => ({
    [ACCESS_FIELD]: "session-or-mfa-pending" as const,
    middleware: [requireAuth({ allowMfaPending: true })],
  }),
  /** A staff session that has passed the code step. Reads only the admin cookie. */
  platform: () => ({ [ACCESS_FIELD]: "platform" as const, middleware: [requireStaff()] }),
  /** A staff session, also one still waiting for its code. Staff logout and `/platform/auth/mfa` only. */
  platformOrMfaPending: () => ({
    [ACCESS_FIELD]: "platform-or-mfa-pending" as const,
    middleware: [requireStaff({ allowMfaPending: true })],
  }),
  /** Any active member of the business in `{tenantId}`. */
  member: () => ({ [ACCESS_FIELD]: "member" as const, middleware: [requireAuth(), requireTenant()] }),
  /** An active member of the business in `{tenantId}` whose role has `key`. */
  permission: (key: PermissionKey, opts: AccessOptions = {}) => ({
    [ACCESS_FIELD]: opts.stepUp ? (`permission:${key}${STEP_UP_SUFFIX}` as const) : (`permission:${key}` as const),
    // Step-up last: an outsider still gets 404 and a role without the key 403, before any step-up hint.
    middleware: [requireAuth(), requireTenant(), requirePermission(key), ...(opts.stepUp ? [requireStepUp()] : [])],
  }),
};
