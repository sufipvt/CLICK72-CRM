import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { env } from "../../config/env";
import { clearSessionCookie, readSessionCookie, writeSessionCookie } from "../../lib/cookies";
import { errorResponses } from "../../lib/errors";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { authOf } from "../../middleware/session";
import {
  CHECK_INBOX_MESSAGE,
  forgotPassword,
  register,
  resendVerification,
  resetPassword,
  verifyEmail,
} from "./account.service";
import {
  CheckInboxResponseSchema,
  EmailOnlyBodySchema,
  LoginBodySchema,
  LoginResponseSchema,
  RegisterBodySchema,
  ResetPasswordBodySchema,
  VerifyEmailBodySchema,
} from "./auth.schemas";
import { login, logout } from "./auth.service";
import { requestMeta } from "./session.service";

export const authRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const loginRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/login",
  tags: ["Auth"],
  summary: "Sign in with email and password",
  description:
    "Public: this is how a session starts. On success sets the session cookie (HttpOnly, SameSite=Lax, Path=/) " +
    "and returns whether a two-factor code is still needed. A cookie already present is ended first. " +
    'Every failure gives the same 401 "Email or password is incorrect.", whether or not the email exists. ' +
    "Limits (docs/04 §2.3): 30 attempts per IP per 15 min and 5 failures per account+IP per 15 min → 429 " +
    "RATE_LIMITED; 10 failures per account per hour lock it for 1 h → 429 ACCOUNT_LOCKED, shown only after the " +
    "right password. Both carry Retry-After (seconds). Needs X-C72-Client: 1.",
  request: {
    body: { required: true, content: { "application/json": { schema: LoginBodySchema } } },
  },
  responses: {
    200: {
      description: "Signed in; the session cookie is set",
      content: { "application/json": { schema: LoginResponseSchema } },
    },
    ...errorResponses(400, 401, 403, 413, 422, 429, 503),
  },
});

const logoutRoute = createRoute({
  ...access.sessionOrMfaPending(),
  method: "post",
  path: "/api/v1/auth/logout",
  tags: ["Auth"],
  summary: "Sign out of this device",
  description:
    "Ends the current session and clears the cookie. Also works for a session still waiting for its " +
    "two-factor code, so the code screen can offer Cancel. Other devices stay signed in. Needs X-C72-Client: 1.",
  responses: {
    204: { description: "Signed out; the cookie is cleared" },
    ...errorResponses(401, 403, 503),
  },
});

authRoutes.openapi(loginRoute, async (c) => {
  const body = c.req.valid("json");
  const result = await login(body, requestMeta(c, c.get("requestId")), readSessionCookie(c));
  const maxAgeSeconds = env.SESSION_MAX_DAYS * 86_400;
  writeSessionCookie(c, result.rawToken, maxAgeSeconds);
  return c.json({ mfaRequired: result.mfaRequired }, 200);
});

authRoutes.openapi(logoutRoute, async (c) => {
  await logout(authOf(c), requestMeta(c, c.get("requestId")));
  clearSessionCookie(c);
  return c.body(null, 204);
});

// ---- Sign-up, verification and password reset (step 1.3, D-027). All public: the caller has no session yet.

const VAGUE =
  "The reply is the same, and takes the same time (at least 600 ms), whether or not the email has an account, " +
  "so it can't be used to find out who is registered.";
const checkInbox = {
  202: {
    description: "Accepted. Always this body.",
    content: { "application/json": { schema: CheckInboxResponseSchema } },
  },
};

const registerRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/register",
  tags: ["Auth"],
  summary: "Sign up and create a new business",
  description:
    "Public: this is how a business starts. Creates the user (email not verified), the business (status trial, " +
    "default lead sources and lost reasons) and the owner membership, then emails a verification link (24 h, " +
    "single use). If the email already has an account nothing is created and that person is emailed instead. " +
    `${VAGUE} Does not sign in: call /auth/login next (an unverified email may sign in). ` +
    "Password rules (422 with fields.password): 10–128 characters, not a common password, not containing the " +
    "part of the email before @. Limits: 5 per IP per hour, 3 per email per hour → 429 RATE_LIMITED with " +
    "Retry-After. Needs X-C72-Client: 1.",
  request: { body: { required: true, content: { "application/json": { schema: RegisterBodySchema } } } },
  responses: { ...checkInbox, ...errorResponses(400, 403, 413, 422, 429, 503) },
});

const verifyEmailRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/verify-email",
  tags: ["Auth"],
  summary: "Confirm an email address from the emailed link",
  description:
    "Public: the link is opened in any browser, signed in or not. Send the link's `token` query parameter. " +
    'Works once, within 24 h. A wrong, expired or used link gives 422 VALIDATION_FAILED "This link has ' +
    'expired or was already used." (fields.token). Limit 30 per IP per hour. Needs X-C72-Client: 1.',
  request: { body: { required: true, content: { "application/json": { schema: VerifyEmailBodySchema } } } },
  responses: { 204: { description: "Email confirmed" }, ...errorResponses(400, 403, 413, 422, 429, 503) },
});

const resendVerificationRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/resend-verification",
  tags: ["Auth"],
  summary: "Send the verification email again",
  description:
    "Public. Sends a new link only when the email belongs to an account not yet verified; older links stop " +
    `working. ${VAGUE} Limits: 10 per IP per hour, 3 per email per hour → 429. Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: { "application/json": { schema: EmailOnlyBodySchema } } } },
  responses: { ...checkInbox, ...errorResponses(400, 403, 413, 422, 429, 503) },
});

const forgotPasswordRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/forgot-password",
  tags: ["Auth"],
  summary: "Email a password reset link",
  description:
    "Public. Emails a reset link (30 min, single use; older links stop working) when the email has an active " +
    `account. ${VAGUE} Limits: 10 per IP per hour, 3 per email per hour → 429. Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: { "application/json": { schema: EmailOnlyBodySchema } } } },
  responses: { ...checkInbox, ...errorResponses(400, 403, 413, 422, 429, 503) },
});

const resetPasswordRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/reset-password",
  tags: ["Auth"],
  summary: "Set a new password from the emailed link",
  description:
    "Public. Sets the new password, signs the account out everywhere, lifts a lock, and emails the person that " +
    "the password changed. Does not sign in: call /auth/login next. A wrong, expired or used link (or an " +
    'account that is no longer active) gives 422 "This link has expired or was already used." (fields.token); ' +
    "a password breaking the rules gives 422 with fields.password. Limit 30 per IP per hour. " +
    "Needs X-C72-Client: 1.",
  request: { body: { required: true, content: { "application/json": { schema: ResetPasswordBodySchema } } } },
  responses: { 204: { description: "Password changed" }, ...errorResponses(400, 403, 413, 422, 429, 503) },
});

authRoutes.openapi(registerRoute, async (c) => {
  await register(c.req.valid("json"), requestMeta(c, c.get("requestId")));
  return c.json({ message: CHECK_INBOX_MESSAGE }, 202);
});

authRoutes.openapi(verifyEmailRoute, async (c) => {
  await verifyEmail(c.req.valid("json").token, requestMeta(c, c.get("requestId")));
  return c.body(null, 204);
});

authRoutes.openapi(resendVerificationRoute, async (c) => {
  await resendVerification(c.req.valid("json").email, requestMeta(c, c.get("requestId")));
  return c.json({ message: CHECK_INBOX_MESSAGE }, 202);
});

authRoutes.openapi(forgotPasswordRoute, async (c) => {
  await forgotPassword(c.req.valid("json").email, requestMeta(c, c.get("requestId")));
  return c.json({ message: CHECK_INBOX_MESSAGE }, 202);
});

authRoutes.openapi(resetPasswordRoute, async (c) => {
  await resetPassword(c.req.valid("json"), requestMeta(c, c.get("requestId")));
  return c.body(null, 204);
});
