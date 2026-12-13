import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { env } from "../config/env";
import { AppError } from "../lib/errors";
import { logger } from "../lib/logger";
import { redis } from "../lib/redis";
import type { AppVariables } from "./request-id";

const FIXED_WINDOW_LUA = `
local current = redis.call("INCR", KEYS[1])
if current == 1 then
  redis.call("PEXPIRE", KEYS[1], ARGV[1])
end
local ttl = redis.call("PTTL", KEYS[1])
return { current, ttl }
`;

export interface RateLimitOptions {
  namespace: string;
  limit: number;
  windowSeconds: number;
  keyFn?: (c: Context<{ Variables: AppVariables }>) => string;
}

function defaultIpKey(c: Context): string {
  const forwarded = c.req.header("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  return c.req.header("x-real-ip") ?? "local";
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

    const identity = options.keyFn ? options.keyFn(c) : defaultIpKey(c);
    const redisKey = `rl:${options.namespace}:${identity}`;

    try {
      if (redis.status === "wait") {
        await redis.connect();
      }
      const result = (await redis.eval(FIXED_WINDOW_LUA, 1, redisKey, String(windowMs))) as [number, number];
      const count = Number(result[0] ?? 1);
      const ttlMs = Math.max(0, Number(result[1] ?? windowMs));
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
