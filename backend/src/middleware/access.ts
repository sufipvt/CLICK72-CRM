import { requireAuth } from "./session";

/**
 * Every route says who may call it (docs/04 §3, deny by default). Spread one of these into `createRoute`:
 *
 *   createRoute({ ...access.session(), method: "get", path: "/api/v1/me", ... })
 *
 * The marker goes into the OpenAPI document as `x-c72-access`, and the route-audit test fails for any
 * route without one. The middleware it carries does the actual check. Step 1.2 adds
 * `access.permission(key)` the same way (session + requireTenant + requirePermission(key)).
 */
export const ACCESS_FIELD = "x-c72-access";

export const ACCESS_LEVELS = ["public", "session", "session-or-mfa-pending"] as const;
export type AccessLevel = (typeof ACCESS_LEVELS)[number];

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
};
