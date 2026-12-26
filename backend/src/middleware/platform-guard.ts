import { createMiddleware } from "hono/factory";
import { env } from "../config/env";
import { clientIp } from "../lib/client-ip";
import { AppError } from "../lib/errors";
import { ipAllowed } from "../lib/ip-allowlist";
import type { AppVariables } from "./request-id";

/**
 * Everything under /api/v1/platform (D-030): never indexed, and with PLATFORM_IP_ALLOWLIST set, any other IP
 * gets the same 404 as a path that does not exist.
 */
export const platformGuardMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  // Set before next(), so replies made by the error handler carry it too.
  c.header("X-Robots-Tag", "noindex, nofollow");
  if (env.PLATFORM_IP_ALLOWLIST && !ipAllowed(env.PLATFORM_IP_ALLOWLIST, clientIp(c))) {
    throw AppError.notFound("The requested endpoint was not found.");
  }
  await next();
});
