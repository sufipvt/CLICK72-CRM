import { PERMISSIONS, type PermissionKey } from "@click72/shared/permissions";
import { requirePermission } from "./permission";
import { requireAuth } from "./session";
import { requireTenant } from "./tenant";

/**
 * Every route says who may call it (docs/04 §3, deny by default). Spread one of these into `createRoute`:
 *
 *   createRoute({ ...access.session(), method: "get", path: "/api/v1/me", ... })
 *   createRoute({ ...access.permission("settings.manage"), method: "patch", path: "/api/v1/t/{tenantId}", ... })
 *
 * The marker goes into the OpenAPI document as `x-c72-access`, and the route-audit test fails for any
 * route without one. The middleware it carries does the actual check. Routes under `/api/v1/t/{tenantId}`
 * must use `member()` or `permission(key)`, and only they may (D-026).
 */
export const ACCESS_FIELD = "x-c72-access";

export const ACCESS_LEVELS = ["public", "session", "session-or-mfa-pending", "member"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number] | `permission:${PermissionKey}`;

/** True for a marker this file can produce. */
export function isKnownAccess(value: unknown): value is AccessLevel {
  if (typeof value !== "string") return false;
  if ((ACCESS_LEVELS as readonly string[]).includes(value)) return true;
  return value.startsWith("permission:") && (PERMISSIONS as readonly string[]).includes(value.slice(11));
}

/** Markers that need the business in the path. */
export function isTenantAccess(value: unknown): boolean {
  return value === "member" || (typeof value === "string" && value.startsWith("permission:"));
}

export const access = {
  /** Anyone may call it. Say why in the route's description. */
  public: () => ({ [ACCESS_FIELD]: "public" as const }),
  /** A live, fully signed-in session (MFA passed when the user has it on). */
  session: () => ({ [ACCESS_FIELD]: "session" as const, middleware: [requireAuth()] }),
  /** A live session, also one still waiting for its MFA code. Logout and (step 1.5) `/auth/mfa` only. */
  sessionOrMfaPending: () => ({
    [ACCESS_FIELD]: "session-or-mfa-pending" as const,
    middleware: [requireAuth({ allowMfaPending: true })],
  }),
  /** Any active member of the business in `{tenantId}`. */
  member: () => ({ [ACCESS_FIELD]: "member" as const, middleware: [requireAuth(), requireTenant()] }),
  /** An active member of the business in `{tenantId}` whose role has `key`. */
  permission: (key: PermissionKey) => ({
    [ACCESS_FIELD]: `permission:${key}` as const,
    middleware: [requireAuth(), requireTenant(), requirePermission(key)],
  }),
};
