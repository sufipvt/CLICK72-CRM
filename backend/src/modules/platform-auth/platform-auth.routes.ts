import { createRoute, OpenAPIHono, type z } from "@hono/zod-openapi";
import { clearSessionCookie, readSessionCookie, writeSessionCookie } from "../../lib/cookies";
import { errorResponses } from "../../lib/errors";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import { staffOf } from "../../middleware/platform-session";
import type { AppVariables } from "../../middleware/request-id";
import { LoginBodySchema } from "../auth/auth.schemas";
import { requestMeta } from "../auth/session.service";
import { StaffCodeBodySchema, StaffLoginResponseSchema, StaffMeSchema } from "./platform-auth.schemas";
import { staffLogin, staffLogout, verifyStaffCode } from "./platform-auth.service";
import { STAFF_PENDING_MINUTES } from "./platform-session.service";

export const platformAuthRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const IP_LIST = "With PLATFORM_IP_ALLOWLIST set, any other IP gets 404.";

const loginRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/platform/auth/login",
  tags: ["Platform"],
  summary: "Staff sign-in, step 1: email and password",
  description:
    "Public: this is how a staff session starts. Sets the admin cookie (__Host-c72_admin_sid, never the customer " +
    "one) with a session that only works for /platform/auth/mfa and logout, and ends after 10 minutes. Every " +
    'failure gives the same 401 "Email or password is incorrect.". Limits: 30 attempts per IP and 5 failures per ' +
    "account+IP per 15 min → 429 RATE_LIMITED; 10 failures per account per hour lock it for 15 min → 429 " +
    `ACCOUNT_LOCKED, shown only after the right password. Both carry Retry-After. ${IP_LIST} Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: { "application/json": { schema: LoginBodySchema } } } },
  responses: {
    200: {
      description: "The password is right; the code is next",
      content: { "application/json": { schema: StaffLoginResponseSchema } },
    },
    ...errorResponses(400, 401, 403, 404, 413, 422, 429, 503),
  },
});

const mfaRoute = createRoute({
  ...access.platformOrMfaPending(),
  method: "post",
  path: "/api/v1/platform/auth/mfa",
  tags: ["Platform"],
  summary: "Staff sign-in, step 2: the authenticator code",
  description:
    "Replaces the admin cookie; the session then lasts 30 minutes without activity and 12 hours at most. A wrong or " +
    "already used code → 422 fields.code; the 5th ends the session → 401. Wrong codes count toward the account " +
    `limits and lock (429). Already passed → 409. There are no recovery codes for staff. ${IP_LIST} ` +
    "Needs X-C72-Client: 1.",
  request: { body: { required: true, content: { "application/json": { schema: StaffCodeBodySchema } } } },
  responses: {
    204: { description: "Signed in; the cookie is replaced" },
    ...errorResponses(400, 401, 403, 404, 409, 413, 422, 429, 503),
  },
});

const logoutRoute = createRoute({
  ...access.platformOrMfaPending(),
  method: "post",
  path: "/api/v1/platform/auth/logout",
  tags: ["Platform"],
  summary: "Staff sign-out",
  description:
    "Ends this session and clears the admin cookie. Also works before the code step, for Cancel on the code " +
    `screen. ${IP_LIST} Needs X-C72-Client: 1.`,
  responses: { 204: { description: "Signed out; the cookie is cleared" }, ...errorResponses(401, 403, 404, 503) },
});

const meRoute = createRoute({
  ...access.platform(),
  method: "get",
  path: "/api/v1/platform/me",
  tags: ["Platform"],
  summary: "The signed-in staff member",
  description: `No staff session → 401 UNAUTHENTICATED; the code step not done → 401 MFA_REQUIRED. ${IP_LIST}`,
  responses: {
    200: { description: "The staff member", content: { "application/json": { schema: StaffMeSchema } } },
    ...errorResponses(401, 404, 503),
  },
});

platformAuthRoutes.openapi(loginRoute, async (c) => {
  const token = await staffLogin(
    c.req.valid("json"),
    requestMeta(c, c.get("requestId")),
    readSessionCookie(c, "admin"),
  );
  writeSessionCookie(c, token, STAFF_PENDING_MINUTES * 60, "admin");
  return c.json({ mfaRequired: true as const }, 200);
});

platformAuthRoutes.openapi(mfaRoute, async (c) => {
  const session = await verifyStaffCode(staffOf(c), c.req.valid("json").code, requestMeta(c, c.get("requestId")));
  const secondsLeft = Math.floor((session.absoluteExpiresAt.getTime() - Date.now()) / 1000);
  writeSessionCookie(c, session.rawToken, secondsLeft, "admin");
  return c.body(null, 204);
});

platformAuthRoutes.openapi(logoutRoute, async (c) => {
  await staffLogout(staffOf(c), requestMeta(c, c.get("requestId")));
  clearSessionCookie(c, "admin");
  return c.body(null, 204);
});

platformAuthRoutes.openapi(meRoute, (c) => {
  const { adminId, email, name, role } = staffOf(c);
  // The database CHECK limits role to these values.
  return c.json({ id: adminId, email, name, role: role as z.infer<typeof StaffMeSchema>["role"] }, 200);
});
