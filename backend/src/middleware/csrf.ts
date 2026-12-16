import { createMiddleware } from "hono/factory";
import { env } from "../config/env";
import { AppError } from "../lib/errors";
import type { AppVariables } from "./request-id";

/** Header every write from our frontends carries (docs/05 §1). A cross-site form or link cannot set it. */
export const CLIENT_HEADER = "X-C72-Client";
export const CLIENT_HEADER_VALUE = "1";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/** Webhooks are called by other servers: no cookie, no Origin; their signature is the proof (docs/04 §5). */
const EXEMPT_PREFIXES = ["/api/v1/hooks/"];

const blocked = () =>
  AppError.forbidden("This request was blocked for security reasons. Refresh the page and try again.");

/**
 * CSRF guard for every state-changing API request (D-008, docs/02 §4).
 * - `X-C72-Client: 1` is required. Browsers only let a cross-site page set custom headers after a CORS
 *   preflight, and the API answers no preflight (CORS is closed, D-021), so its presence proves same-origin.
 * - `Origin`, when the browser sends it, must be one of APP_ORIGINS. `Origin: null` (sandboxed frames,
 *   some redirects) is rejected.
 */
export function csrfMiddleware(allowedOrigins: readonly string[] = env.APP_ORIGINS) {
  const allowed = new Set(allowedOrigins);

  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    if (SAFE_METHODS.has(c.req.method) || EXEMPT_PREFIXES.some((p) => c.req.path.startsWith(p))) {
      await next();
      return;
    }

    if (c.req.header(CLIENT_HEADER) !== CLIENT_HEADER_VALUE) throw blocked();

    const origin = c.req.header("Origin");
    if (origin !== undefined && !allowed.has(origin)) throw blocked();

    await next();
  });
}
