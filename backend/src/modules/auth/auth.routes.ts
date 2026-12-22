import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { env } from "../../config/env";
import { clearSessionCookie, readSessionCookie, writeSessionCookie } from "../../lib/cookies";
import { errorResponses } from "../../lib/errors";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { authOf } from "../../middleware/session";
import { LoginBodySchema, LoginResponseSchema } from "./auth.schemas";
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
