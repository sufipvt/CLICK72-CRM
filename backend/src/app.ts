import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { env } from "./config/env";
import { db } from "./lib/db";
import { AppError, errorResponses } from "./lib/errors";
import { pingRedis } from "./lib/redis";
import { csrfMiddleware } from "./middleware/csrf";
import { handleError, handleNotFound, zodValidationHook } from "./middleware/error-handler";
import { rateLimitMiddleware } from "./middleware/rate-limit";
import { type AppVariables, requestIdMiddleware } from "./middleware/request-id";
import { requestLogMiddleware } from "./middleware/request-log";
import { securityHeadersMiddleware } from "./middleware/security-headers";

export const API_VERSION = "0.1.0";

export const OPENAPI_CONFIG = {
  openapi: "3.1.0",
  info: {
    title: "Click 72 CRM API",
    version: API_VERSION,
    description: "Click 72 CRM backend API. Phase 0: foundation, health/readiness probes, and error envelope.",
  },
  servers: [{ url: "/" }],
};

export const app = new OpenAPIHono<{ Variables: AppVariables }>({
  defaultHook: zodValidationHook,
});

app.use("*", requestIdMiddleware);
app.use("*", securityHeadersMiddleware);
app.use("*", requestLogMiddleware);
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
  method: "get",
  path: "/health",
  tags: ["Health"],
  summary: "Liveness probe",
  description: "Returns ok when the API process is running without hitting external dependencies.",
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
  method: "get",
  path: "/ready",
  tags: ["Health"],
  summary: "Readiness probe",
  description: "Verifies PostgreSQL and Redis connectivity before accepting traffic.",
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

if (env.NODE_ENV !== "production") {
  app.doc31("/openapi", OPENAPI_CONFIG);
}
