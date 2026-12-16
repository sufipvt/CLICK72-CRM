import { createMiddleware } from "hono/factory";
import { env } from "../config/env";
import type { AppVariables } from "./request-id";

export const securityHeadersMiddleware = createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
  await next();
  // D-019: private API responses are never cached.
  c.header("Cache-Control", "no-store");
  c.header("Pragma", "no-cache");
  c.header("X-Content-Type-Options", "nosniff");
  c.header("X-Frame-Options", "DENY");
  c.header("Referrer-Policy", "strict-origin-when-cross-origin");
  c.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  c.header("Cross-Origin-Opener-Policy", "same-origin");
  if (env.NODE_ENV === "production") {
    // Handbook §11: HSTS in production. Browsers ignore it over plain HTTP, so dev is unaffected.
    c.header("Strict-Transport-Security", "max-age=31536000; includeSubDomains");
  }
});
