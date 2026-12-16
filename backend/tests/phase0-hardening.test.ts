import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Writable } from "node:stream";
import { Hono } from "hono";
import pino from "pino";
import { app } from "../src/app";
import { env } from "../src/config/env";
import { clientIp } from "../src/lib/client-ip";
import { REDACT_PATHS } from "../src/lib/logger";

function ipApp(hops: number, socketAddress?: string) {
  const ipTest = new Hono();
  ipTest.get("/ip", (c) => c.text(clientIp(c, hops)));
  const server = socketAddress ? { requestIP: () => ({ address: socketAddress }) } : undefined;
  return async (headers: Record<string, string> = {}) => {
    const res = await ipTest.request("/ip", { headers }, server);
    return res.text();
  };
}

describe("client IP (D-020)", () => {
  test("ignores X-Forwarded-For when no proxy is trusted", async () => {
    const get = ipApp(0, "10.0.0.7");
    expect(await get({ "X-Forwarded-For": "6.6.6.6" })).toBe("10.0.0.7");
  });

  test("behind one proxy, takes the right-most entry, not the client-written left-most", async () => {
    const get = ipApp(1, "172.18.0.2");
    expect(await get({ "X-Forwarded-For": "6.6.6.6, 203.0.113.9" })).toBe("203.0.113.9");
    expect(await get({ "X-Forwarded-For": "203.0.113.9" })).toBe("203.0.113.9");
  });

  test("falls back to the socket address when the header is missing", async () => {
    expect(await ipApp(1, "172.18.0.2")()).toBe("172.18.0.2");
    expect(await ipApp(1)()).toBe("unknown");
  });
});

describe("request body limit", () => {
  test("rejects a body over MAX_BODY_BYTES with 413 and the error envelope", async () => {
    const body = "x".repeat(env.MAX_BODY_BYTES + 1);
    const res = await app.request("/api/v1/anything", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body,
    });
    expect(res.status).toBe(413);
    const json = (await res.json()) as { error: { code: string; requestId: string } };
    expect(json.error.code).toBe("PAYLOAD_TOO_LARGE");
    expect(json.error.requestId.length).toBeGreaterThan(0);
  });

  test("lets a small body through to routing", async () => {
    const res = await app.request("/api/v1/anything", {
      method: "POST",
      headers: { "X-C72-Client": "1" },
      body: "{}",
    });
    expect(res.status).toBe(404);
  });
});

describe("security headers", () => {
  test("no HSTS outside production; no-store always", async () => {
    const res = await app.request("/health");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Strict-Transport-Security")).toBeNull();
  });
});

describe("log redaction", () => {
  test("hides top-level and one-level-deep emails and phones", () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const log = pino({ redact: { paths: REDACT_PATHS, censor: "[REDACTED]" } }, sink);
    log.info({ email: "a@example.com", phone: "+919876543210", lead: { email: "b@example.com" } }, "test");
    const out = lines.join("");
    expect(out).not.toContain("a@example.com");
    expect(out).not.toContain("b@example.com");
    expect(out).not.toContain("9876543210");
  });
});

describe("migrations (D-020)", () => {
  test("leave no runtime role with a password written in the repo", () => {
    const dir = resolve(import.meta.dir, "../prisma/migrations");
    const folders = readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
    const sql = folders.map((f) => readFileSync(resolve(dir, f, "migration.sql"), "utf8"));
    const last = new Map<string, string>();
    for (const file of sql) {
      for (const m of file.matchAll(/(?:CREATE|ALTER) ROLE (c72_\w+)[^;]*?PASSWORD (NULL|'[^']*')/gi)) {
        last.set(m[1] as string, (m[2] as string).toUpperCase());
      }
    }
    expect(last.size).toBe(3);
    for (const [, value] of last) expect(value).toBe("NULL");
  });
});
