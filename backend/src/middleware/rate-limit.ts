import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { env } from "../config/env";
import { clientIp } from "../lib/client-ip";
import { AppError } from "../lib/errors";
import { hitWindow } from "../lib/fixed-window";
import { logger } from "../lib/logger";
import type { AppVariables } from "./request-id";

export interface RateLimitOptions {
  namespace: string;
  limit: number;
  windowSeconds: number;
  keyFn?: (c: Context<{ Variables: AppVariables }>) => string;
}

/**
 * Redis fixed-window rate limiter (D-010).
 * Fails open when Redis is unreachable (logged); login lockout also lives in Postgres.
 */
export function rateLimitMiddleware(options: RateLimitOptions) {
  const windowMs = options.windowSeconds * 1000;

  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    if (!env.RATE_LIMIT_ENABLED) {
      await next();
      return;
    }

    const identity = options.keyFn ? options.keyFn(c) : clientIp(c);
    const redisKey = `rl:${options.namespace}:${identity}`;

    try {
      const { count, ttlMs } = await hitWindow(redisKey, windowMs);
      const remaining = Math.max(0, options.limit - count);
      const resetSeconds = Math.ceil(ttlMs / 1000);

      c.header("RateLimit-Limit", String(options.limit));
      c.header("RateLimit-Remaining", String(remaining));
      c.header("RateLimit-Reset", String(resetSeconds));

      if (count > options.limit) {
        throw AppError.rateLimited(Math.max(1, resetSeconds));
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      logger.warn({ err, namespace: options.namespace }, "Rate limiter failed open due to Redis error");
    }

    await next();
  });
}
