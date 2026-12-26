import { createMiddleware } from "hono/factory";
import { uuidv7 } from "../lib/time";

/** Set by `requireAuth` (middleware/session.ts). Never holds the raw session token. */
export type AuthContext = {
  userId: string;
  sessionId: string;
  /** The user has MFA on and this session has not passed the code step yet (only routes that allow it see this). */
  mfaPending: boolean;
  /** The user has two-step login turned on (D-029). */
  mfaEnabled: boolean;
  /** When this session last proved itself for a step-up route, or null (D-029). */
  stepUpAt: Date | null;
};

/** Set by `requireTenant` (middleware/tenant.ts): the caller's active membership in the business in the URL. */
export type TenantAccess = {
  tenantId: string;
  userId: string;
  /** `tenant_users.id`: the id leads and lead sources point at. */
  membershipId: string;
  roleKey: string;
  permissions: readonly string[];
  timezone: string;
  defaultCountry: string;
};

/** Set by `requireStaff` (middleware/platform-session.ts): a Click 72 staff member, never a customer user (D-030). */
export type StaffContext = {
  adminId: string;
  sessionId: string;
  email: string;
  name: string;
  role: string;
  /** The code step is not done yet (only routes that allow it see this). */
  mfaPending: boolean;
};

export type AppVariables = {
  requestId: string;
  auth?: AuthContext;
  tenant?: TenantAccess;
  staff?: StaffContext;
};

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]{8,128}$/;

export const requestIdMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const incoming = c.req.header("X-Request-Id");
  const requestId = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : uuidv7();
  c.set("requestId", requestId);
  await next();
  c.header("X-Request-Id", requestId);
});
