import type { Context } from "hono";
import { env } from "../config/env";

type BunServerLike = { requestIP?: (req: Request) => { address: string } | null };

function socketAddress(c: Context): string | undefined {
  // Bun.serve passes the server as the second fetch argument, which Hono exposes as c.env.
  const server = c.env as BunServerLike | undefined;
  if (!server || typeof server.requestIP !== "function") return undefined;
  return server.requestIP(c.req.raw)?.address ?? undefined;
}

/**
 * The caller's IP address, safe to use for rate limits and audit (handbook §11, D-020).
 *
 * `X-Forwarded-For` is read only when TRUST_PROXY_HOPS > 0, and then from the right:
 * each trusted proxy (Caddy) appends the address it received the request from, so the
 * entry TRUST_PROXY_HOPS places from the end is the real client. Anything to the left of
 * it was written by the client and is never trusted.
 */
export function clientIp(c: Context, hops: number = env.TRUST_PROXY_HOPS): string {
  if (hops > 0) {
    const entries = (c.req.header("x-forwarded-for") ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const fromProxy = entries[entries.length - hops];
    if (fromProxy) return fromProxy;
  }
  return socketAddress(c) ?? "unknown";
}
