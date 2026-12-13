import { createMiddleware } from "hono/factory";
import { routePath } from "hono/route";
import { logger } from "../lib/logger";
import type { AppVariables } from "./request-id";

export const requestLogMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  const start = performance.now();
  await next();
  const durationMs = Math.round((performance.now() - start) * 100) / 100;

  logger.info(
    {
      requestId: c.get("requestId"),
      method: c.req.method,
      route: routePath(c),
      path: c.req.path,
      status: c.res.status,
      durationMs,
    },
    "HTTP request",
  );
});
