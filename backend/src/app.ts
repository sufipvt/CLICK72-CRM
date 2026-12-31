import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { env } from "./config/env";
import { db } from "./lib/db";
import { AppError, errorResponses } from "./lib/errors";
import { pingRedis } from "./lib/redis";
import { access } from "./middleware/access";
import { csrfMiddleware } from "./middleware/csrf";
import { handleError, handleNotFound, zodValidationHook } from "./middleware/error-handler";
import { platformGuardMiddleware } from "./middleware/platform-guard";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { type AppVariables, requestIdMiddleware } from "./middleware/request-id";
import { requestLogMiddleware } from "./middleware/request-log";
import { securityHeadersMiddleware } from "./middleware/security-headers";
import { authRoutes } from "./modules/auth/auth.routes";
import { invitationRoutes } from "./modules/invitations/invitations.routes";
import { leadSourceRoutes } from "./modules/lead-sources/lead-sources.routes";
import { leadRoutes } from "./modules/leads/leads.routes";
import { lostReasonRoutes } from "./modules/lost-reasons/lost-reasons.routes";
import { meRoutes } from "./modules/me/me.routes";
import { meSecurityRoutes } from "./modules/me/me-security.routes";
import { memberRoutes } from "./modules/members/members.routes";
import { platformAuthRoutes } from "./modules/platform-auth/platform-auth.routes";
import { roleRoutes } from "./modules/roles/roles.routes";
import { teamRoutes } from "./modules/teams/teams.routes";
import { tenantRoutes } from "./modules/tenant/tenant.routes";

export const API_VERSION = "0.8.0";

export const OPENAPI_CONFIG = {
  openapi: "3.1.0",
  info: {
    title: "Click 72 CRM API",
    version: API_VERSION,
    description: [
      "Click 72 CRM backend API.",
      "",
      "Every operation carries `x-c72-access`: who may call it. public · session · session-or-mfa-pending ·",
      "member (any active member of the business in {tenantId}) · permission:<key> (a member whose role has <key>) ·",
      "platform (Click 72 staff, admin cookie, code step passed) · platform-or-mfa-pending (staff, also before the code).",
      "A `+step-up` suffix means the session must also have proved itself via POST /api/v1/me/step-up in the last",
      '5 minutes; otherwise 401 MFA_REQUIRED with fields[0].path = "stepUp".',
      "",
      "Changelog:",
      "- 0.8.0 (step 2.1): POST /api/v1/t/{tenantId}/leads (phone normalisation, sequential leadNumber, " +
        "scoped duplicate 409 DUPLICATE_LEAD / force, Idempotency-Key) and GET /api/v1/t/{tenantId}/leads/{id} " +
        "(ETag + role scope policy).",
      "- 0.7.0 (step 1.6): staff sign-in for the admin app: POST /api/v1/platform/auth/login, /platform/auth/mfa, " +
        "/platform/auth/logout, GET /api/v1/platform/me. Own cookie; a customer session never works there, or the reverse.",
      "- 0.6.0 (step 1.5): POST /api/v1/auth/mfa; PATCH /api/v1/me; POST /me/password, /me/step-up, /me/mfa/setup, " +
        "/me/mfa/enable, /me/mfa/disable, /me/mfa/recovery-codes; GET /me/sessions, DELETE /me/sessions/{id}, " +
        "POST /me/sessions/sign-out-others. Step-up on PATCH …/members/{id} and POST …/members/{id}/deactivate. " +
        "New error code MFA_SETUP_REQUIRED (403) on business routes when the business requires two-step login.",
      "- 0.5.0 (step 1.4): GET …/members, GET/PATCH …/members/{id}, POST …/members/{id}/deactivate · /reactivate; " +
        "GET/POST …/invitations, POST …/invitations/{id}/resend · /revoke; GET/POST …/teams, PATCH …/teams/{id}, " +
        "PUT …/teams/{id}/members; GET …/roles; POST /api/v1/auth/invitations/lookup · /accept.",
      "- 0.4.0 (step 1.3): POST /api/v1/auth/register, /auth/verify-email, /auth/resend-verification, " +
        "/auth/forgot-password, /auth/reset-password. Register, resend and forgot always answer 202 with the same body.",
      "- 0.3.0 (step 1.2): business access checks on /api/v1/t/{tenantId}/…; GET/PATCH /api/v1/t/{tenantId}; " +
        "GET/POST /api/v1/t/{tenantId}/lost-reasons, PATCH …/lost-reasons/{id}; GET/POST …/lead-sources, PATCH …/lead-sources/{id}.",
      "- 0.2.0 (step 1.1): POST /api/v1/auth/login, POST /api/v1/auth/logout, GET /api/v1/me.",
      "- 0.1.0 (Phase 0): health/readiness probes and the error envelope.",
    ].join("\n"),
  },
  servers: [{ url: "/" }],
};

export const app = new OpenAPIHono<{ Variables: AppVariables }>({
  defaultHook: zodValidationHook,
});

app.use("*", requestIdMiddleware);
app.use("*", securityHeadersMiddleware);
app.use("*", requestLogMiddleware);
app.use("/api/v1/platform/*", platformGuardMiddleware);
app.use("/api/*", rateLimitMiddleware({ namespace: "api-global", limit: 300, windowSeconds: 60 }));
// Handbook §9: request bodies are capped (1 MB default). Checked after the rate limit so floods are counted first.
app.use(
  "/api/*",
  bodyLimit({
    maxSize: env.MAX_BODY_BYTES,
    onError: () => {
      throw AppError.payloadTooLarge(`The request is larger than ${Math.floor(env.MAX_BODY_BYTES / 1024)} KB.`);
    },
  }),
);

// D-008 / D-021: writes must come from our own frontends. CORS stays closed: no Access-Control-* headers.
app.use("/api/*", csrfMiddleware());

app.onError(handleError);
app.notFound(handleNotFound);

const HealthResponseSchema = z
  .object({
    status: z.literal("ok"),
    timestamp: z.string().datetime(),
  })
  .openapi("HealthResponse");

const ReadyResponseSchema = z
  .object({
    status: z.literal("ready"),
    checks: z.object({
      postgres: z.literal("ok"),
      redis: z.literal("ok"),
    }),
  })
  .openapi("ReadyResponse");

const healthRoute = createRoute({
  ...access.public(),
  method: "get",
  path: "/health",
  tags: ["Health"],
  summary: "Liveness probe",
  description:
    "Public (for the load balancer). Returns ok when the API process is running without hitting external dependencies.",
  responses: {
    200: {
      description: "API process is alive",
      content: {
        "application/json": {
          schema: HealthResponseSchema,
        },
      },
    },
  },
});

const readyRoute = createRoute({
  ...access.public(),
  method: "get",
  path: "/ready",
  tags: ["Health"],
  summary: "Readiness probe",
  description: "Public (for the load balancer). Verifies PostgreSQL and Redis connectivity before accepting traffic.",
  responses: {
    200: {
      description: "Dependencies are reachable",
      content: {
        "application/json": {
          schema: ReadyResponseSchema,
        },
      },
    },
    ...errorResponses(503),
  },
});

app.openapi(healthRoute, (c) => {
  return c.json({ status: "ok" as const, timestamp: new Date().toISOString() }, 200);
});

app.openapi(readyRoute, async (c) => {
  try {
    await Promise.all([db.ping(), pingRedis()]);
  } catch (err) {
    throw new AppError(503, "SERVICE_UNAVAILABLE", "Database or Redis is not reachable.", { cause: err });
  }

  return c.json(
    {
      status: "ready" as const,
      checks: {
        postgres: "ok" as const,
        redis: "ok" as const,
      },
    },
    200,
  );
});

app.route("/", authRoutes);
app.route("/", meRoutes);
app.route("/", meSecurityRoutes);
app.route("/", tenantRoutes);
app.route("/", lostReasonRoutes);
app.route("/", leadSourceRoutes);
app.route("/", leadRoutes);
app.route("/", memberRoutes);
app.route("/", invitationRoutes);
app.route("/", teamRoutes);
app.route("/", roleRoutes);
app.route("/", platformAuthRoutes);

if (env.NODE_ENV !== "production") {
  app.doc31("/openapi", OPENAPI_CONFIG);
}
