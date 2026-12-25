import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import type { Context } from "hono";
import { env } from "../../config/env";
import { clearSessionCookie, writeSessionCookie } from "../../lib/cookies";
import { errorResponses } from "../../lib/errors";
import { jsonContent as json } from "../../lib/route-schemas";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { authOf } from "../../middleware/session";
import { disableMfa, enableMfa, regenerateRecoveryCodes, setupMfa, stepUp, verifyLoginCode } from "../auth/mfa.service";
import { requestMeta } from "../auth/session.service";
import { MeResponseSchema } from "./me.schemas";
import { getMe } from "./me.service";
import {
  CodeBodySchema,
  MePatchSchema,
  MfaSetupResponseSchema,
  PasswordBodySchema,
  PasswordChangeBodySchema,
  RecoveryCodesLeftSchema,
  RecoveryCodesSchema,
  SecondFactorBodySchema,
  SessionListSchema,
  SessionParamsSchema,
  SignedOutSchema,
  StepUpBodySchema,
} from "./me-security.schemas";
import { changePassword, endSession, listSessions, signOutOthers, updateMyName } from "./me-security.service";

// Step 1.5 (D-029): two-step login, step-up, password change, sessions, name.

export const meSecurityRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

type Ctx = Context<{ Variables: AppVariables }>;
const meta = (c: Ctx) => requestMeta(c, c.get("requestId"));
/** A rotated token goes straight into the cookie; the old one has stopped working (docs/04 §2.2). */
const setCookie = (c: Ctx, rawToken: string) => writeSessionCookie(c, rawToken, env.SESSION_MAX_DAYS * 86_400);

const NEW_COOKIE = "Sets a new session cookie: the old token stops working at once.";
const WRONG_CODE =
  '422 "That code didn\'t work…" (fields.code) for every wrong, reused or unknown code; it counts toward the ' +
  "account lock (429 ACCOUNT_LOCKED, 429 RATE_LIMITED as at login). The 5th wrong code on one session ends it " +
  "→ 401 UNAUTHENTICATED: send the person to sign in again.";
const STEP_UP =
  'Step-up: without a proof in the last 5 minutes → 401 MFA_REQUIRED with fields[0].path "stepUp"; show the ' +
  "step-up dialog, call POST /api/v1/me/step-up, then retry.";

const mfaLoginRoute = createRoute({
  ...access.sessionOrMfaPending(),
  method: "post",
  path: "/api/v1/auth/mfa",
  tags: ["Auth"],
  summary: "Enter the two-step login code after the password",
  description:
    "For a session that got `mfaRequired: true` from login. Send `code` (6 digits from the authenticator app) or " +
    "`recoveryCode` (single use; the reply says how many are left). On success the session is fully signed in. " +
    `${NEW_COOKIE} ${WRONG_CODE} A session that already passed → 409. Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: json(SecondFactorBodySchema) } },
  responses: {
    200: { description: "Signed in", content: json(RecoveryCodesLeftSchema) },
    ...errorResponses(400, 401, 403, 409, 413, 422, 429, 503),
  },
});

const patchMeRoute = createRoute({
  ...access.session(),
  method: "patch",
  path: "/api/v1/me",
  tags: ["Me"],
  summary: "Change your name",
  description: "Only the name. A phone number belongs to each business, not here. Needs X-C72-Client: 1.",
  request: { body: { required: true, content: json(MePatchSchema) } },
  responses: {
    200: { description: "The signed-in user", content: json(MeResponseSchema) },
    ...errorResponses(400, 401, 403, 413, 422, 503),
  },
});

const passwordRoute = createRoute({
  ...access.session(),
  method: "post",
  path: "/api/v1/me/password",
  tags: ["Me"],
  summary: "Change your password",
  description:
    "Wrong currentPassword → 422 (fields.currentPassword) and counts toward the sign-in limits (429 as at login). " +
    "A newPassword breaking the rules → 422 (fields.newPassword). On success every other device is signed out, " +
    `an email tells the person, and this browser stays signed in. ${NEW_COOKIE} Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: json(PasswordChangeBodySchema) } },
  responses: { 204: { description: "Password changed" }, ...errorResponses(400, 401, 403, 413, 422, 429, 503) },
});

const stepUpRoute = createRoute({
  ...access.session(),
  method: "post",
  path: "/api/v1/me/step-up",
  tags: ["Me"],
  summary: "Confirm it's you before a sensitive action",
  description:
    "Covers step-up routes for 5 minutes. Users with two-step login send `code` or `recoveryCode` (single use); " +
    "users without it send `password`. The wrong kind for the user → 422. Wrong password → 422 " +
    `(fields.password), counted as at login. ${WRONG_CODE} ${NEW_COOKIE} Needs X-C72-Client: 1.`,
  request: { body: { required: true, content: json(StepUpBodySchema) } },
  responses: {
    200: { description: "Confirmed for 5 minutes", content: json(RecoveryCodesLeftSchema) },
    ...errorResponses(400, 401, 403, 413, 422, 429, 503),
  },
});

const setupRoute = createRoute({
  ...access.session(),
  method: "post",
  path: "/api/v1/me/mfa/setup",
  tags: ["Me"],
  summary: "Start turning on two-step login",
  description:
    "Needs the current password (wrong → 422 fields.password, counted as at login). Returns a new secret, shown " +
    "only here: as an otpauth:// URI for a QR code and as text. Nothing changes for sign-in until " +
    "/me/mfa/enable. Calling again replaces the waiting secret. Already on → 409. Needs X-C72-Client: 1.",
  request: { body: { required: true, content: json(PasswordBodySchema) } },
  responses: {
    200: { description: "Scan or type this into the authenticator app", content: json(MfaSetupResponseSchema) },
    ...errorResponses(400, 401, 403, 409, 413, 422, 429, 503),
  },
});

const enableRoute = createRoute({
  ...access.session(),
  method: "post",
  path: "/api/v1/me/mfa/enable",
  tags: ["Me"],
  summary: "Finish turning on two-step login",
  description:
    "A code from the app proves it was set up. Turns two-step login on, returns 10 recovery codes (only here), " +
    `signs out every other device and emails the person. ${NEW_COOKIE} Wrong code → 422 (fields.code). Already on, ` +
    "or no setup waiting → 409. Needs X-C72-Client: 1.",
  request: { body: { required: true, content: json(CodeBodySchema) } },
  responses: {
    200: { description: "On; save the recovery codes now", content: json(RecoveryCodesSchema) },
    ...errorResponses(400, 401, 403, 409, 413, 422, 429, 503),
  },
});

const disableRoute = createRoute({
  ...access.session({ stepUp: true }),
  method: "post",
  path: "/api/v1/me/mfa/disable",
  tags: ["Me"],
  summary: "Turn off two-step login",
  description:
    `${STEP_UP} A business you are an active member of requires two-step login → 409 "<Business> requires ` +
    'two-step login." Already off → 409. Emails the person. Needs X-C72-Client: 1.',
  responses: { 204: { description: "Off" }, ...errorResponses(401, 403, 409, 503) },
});

const recoveryCodesRoute = createRoute({
  ...access.session({ stepUp: true }),
  method: "post",
  path: "/api/v1/me/mfa/recovery-codes",
  tags: ["Me"],
  summary: "Get a new set of recovery codes",
  description: `${STEP_UP} 10 new codes, shown only here; the old ones stop working. MFA off → 409. Needs X-C72-Client: 1.`,
  responses: {
    200: { description: "New codes; save them now", content: json(RecoveryCodesSchema) },
    ...errorResponses(401, 403, 409, 503),
  },
});

const sessionsRoute = createRoute({
  ...access.session(),
  method: "get",
  path: "/api/v1/me/sessions",
  tags: ["Me"],
  summary: "Where you are signed in",
  description: "Live sessions only, most recently used first. `current` marks this browser.",
  responses: { 200: { description: "Sessions", content: json(SessionListSchema) }, ...errorResponses(401, 503) },
});

const endSessionRoute = createRoute({
  ...access.session(),
  method: "delete",
  path: "/api/v1/me/sessions/{id}",
  tags: ["Me"],
  summary: "Sign out one device",
  description:
    "Your own live sessions only; another person's id, or one already ended → 404. Ending this browser's own " +
    "session also clears the cookie, like logout. Needs X-C72-Client: 1.",
  request: { params: SessionParamsSchema },
  responses: { 204: { description: "Signed out" }, ...errorResponses(400, 401, 403, 404, 503) },
});

const signOutOthersRoute = createRoute({
  ...access.session(),
  method: "post",
  path: "/api/v1/me/sessions/sign-out-others",
  tags: ["Me"],
  summary: "Sign out every other device",
  description: "This browser stays signed in. Needs X-C72-Client: 1.",
  responses: { 200: { description: "Done", content: json(SignedOutSchema) }, ...errorResponses(401, 403, 503) },
});

meSecurityRoutes.openapi(mfaLoginRoute, async (c) => {
  const result = await verifyLoginCode(authOf(c), c.req.valid("json"), meta(c));
  setCookie(c, result.rawToken);
  return c.json({ recoveryCodesLeft: result.recoveryCodesLeft }, 200);
});

meSecurityRoutes.openapi(patchMeRoute, async (c) => {
  const auth = authOf(c);
  await updateMyName(auth, c.req.valid("json").name, meta(c));
  return c.json(await getMe(auth.userId), 200);
});

meSecurityRoutes.openapi(passwordRoute, async (c) => {
  setCookie(c, await changePassword(authOf(c), c.req.valid("json"), meta(c)));
  return c.body(null, 204);
});

meSecurityRoutes.openapi(stepUpRoute, async (c) => {
  const result = await stepUp(authOf(c), c.req.valid("json"), meta(c));
  setCookie(c, result.rawToken);
  return c.json({ recoveryCodesLeft: result.recoveryCodesLeft }, 200);
});

meSecurityRoutes.openapi(setupRoute, async (c) => {
  return c.json(await setupMfa(authOf(c), c.req.valid("json").password, meta(c)), 200);
});

meSecurityRoutes.openapi(enableRoute, async (c) => {
  const result = await enableMfa(authOf(c), c.req.valid("json").code, meta(c));
  setCookie(c, result.rawToken);
  return c.json({ recoveryCodes: result.recoveryCodes }, 200);
});

meSecurityRoutes.openapi(disableRoute, async (c) => {
  await disableMfa(authOf(c), meta(c));
  return c.body(null, 204);
});

meSecurityRoutes.openapi(recoveryCodesRoute, async (c) => {
  return c.json({ recoveryCodes: await regenerateRecoveryCodes(authOf(c), meta(c)) }, 200);
});

meSecurityRoutes.openapi(sessionsRoute, async (c) => c.json(await listSessions(authOf(c)), 200));

meSecurityRoutes.openapi(endSessionRoute, async (c) => {
  const auth = authOf(c);
  const { id } = c.req.valid("param");
  await endSession(auth, id, meta(c));
  if (id === auth.sessionId) clearSessionCookie(c);
  return c.body(null, 204);
});

meSecurityRoutes.openapi(signOutOthersRoute, async (c) => {
  return c.json({ signedOut: await signOutOthers(authOf(c), meta(c)) }, 200);
});
