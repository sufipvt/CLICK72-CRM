import { describe, expect, test } from "bun:test";
import { Hono } from "hono";
import { app } from "../src/app";
import { AppError } from "../src/lib/errors";
import { csrfMiddleware } from "../src/middleware/csrf";

const APP_ORIGIN = "http://localhost:5173";

function guarded() {
  const g = new Hono();
  g.onError((err, c) => c.json({ code: err instanceof AppError ? err.code : "INTERNAL_ERROR" }, 403));
  g.use("/api/*", csrfMiddleware([APP_ORIGIN]));
  g.all("/api/*", (c) => c.text("ok"));
  return async (method: string, path: string, headers: Record<string, string> = {}) => {
    const res = await g.request(path, { method, headers });
    return res.status;
  };
}

describe("CSRF guard (D-008)", () => {
  const call = guarded();

  test("allows reads without the client header", async () => {
    expect(await call("GET", "/api/v1/leads")).toBe(200);
    expect(await call("HEAD", "/api/v1/leads")).toBe(200);
  });

  test("blocks every write without X-C72-Client: 1", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      expect(await call(method, "/api/v1/leads")).toBe(403);
      expect(await call(method, "/api/v1/leads", { "X-C72-Client": "web" })).toBe(403);
    }
  });

  test("allows a write with the header and no Origin, or our Origin", async () => {
    expect(await call("POST", "/api/v1/leads", { "X-C72-Client": "1" })).toBe(200);
    expect(await call("POST", "/api/v1/leads", { "X-C72-Client": "1", Origin: APP_ORIGIN })).toBe(200);
  });

  test("blocks a write from another Origin or Origin: null, even with the header", async () => {
    expect(await call("POST", "/api/v1/leads", { "X-C72-Client": "1", Origin: "https://evil.example" })).toBe(403);
    expect(await call("POST", "/api/v1/leads", { "X-C72-Client": "1", Origin: "null" })).toBe(403);
    expect(await call("POST", "/api/v1/leads", { "X-C72-Client": "1", Origin: `${APP_ORIGIN}.evil.example` })).toBe(
      403,
    );
  });

  test("leaves webhooks to their signature check", async () => {
    expect(await call("POST", "/api/v1/hooks/website/abc")).toBe(200);
  });
});

describe("CSRF and CORS on the real app (D-021)", () => {
  test("a write without the header gets 403 FORBIDDEN in the error envelope", async () => {
    const res = await app.request("/api/v1/anything", { method: "POST", body: "{}" });
    expect(res.status).toBe(403);
    const json = (await res.json()) as { error: { code: string; requestId: string } };
    expect(json.error.code).toBe("FORBIDDEN");
    expect(json.error.requestId.length).toBeGreaterThan(0);
  });

  test("sends no CORS headers, so other sites cannot read API responses", async () => {
    const preflight = await app.request("/api/v1/anything", {
      method: "OPTIONS",
      headers: { Origin: APP_ORIGIN, "Access-Control-Request-Method": "POST" },
    });
    expect(preflight.headers.get("Access-Control-Allow-Origin")).toBeNull();
    const read = await app.request("/health", { headers: { Origin: "https://evil.example" } });
    expect(read.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(read.headers.get("Access-Control-Allow-Credentials")).toBeNull();
  });
});
