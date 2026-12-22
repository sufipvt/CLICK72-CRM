import { describe, expect, test } from "bun:test";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { app } from "../src/app";
import { access } from "../src/middleware/access";
import { documentedAccess, routeAccessProblems } from "./helpers/route-audit";

const ok = { 200: { description: "ok" } };

describe("route audit: every route is public() or protected (docs/04 §3)", () => {
  test("the real app has no route without a marker", () => {
    expect(routeAccessProblems(app)).toEqual([]);
  });

  test("the step 1.1 routes carry the expected markers", () => {
    const levels = documentedAccess(app);
    expect(levels.get("GET /health")).toBe("public");
    expect(levels.get("GET /ready")).toBe("public");
    expect(levels.get("POST /api/v1/auth/login")).toBe("public");
    expect(levels.get("POST /api/v1/auth/logout")).toBe("session-or-mfa-pending");
    expect(levels.get("GET /api/v1/me")).toBe("session");
  });

  test("an OpenAPI route without a marker makes the audit fail", () => {
    const probe = new OpenAPIHono();
    probe.openapi(createRoute({ ...access.public(), method: "get", path: "/fine", responses: ok }), (c) => c.text(""));
    probe.openapi(createRoute({ method: "get", path: "/forgot/{id}", responses: ok }), (c) => c.text(""));
    expect(routeAccessProblems(probe)).toEqual([
      "GET /forgot/{id} has no access marker (spread access.public() or access.session() into createRoute)",
    ]);
  });

  test("a plain Hono route, outside OpenAPI, makes the audit fail", () => {
    const probe = new OpenAPIHono();
    probe.use("/api/*", async (_c, next) => next());
    probe.post("/api/v1/sneaky/:id", (c) => c.text(""));
    expect(routeAccessProblems(probe)).toEqual([
      "POST /api/v1/sneaky/{id} is served but not in the OpenAPI document, so it has no access marker",
    ]);
  });

  test("a protected route rejects a request with no session", async () => {
    const res = await app.request("/api/v1/me");
    expect(res.status).toBe(401);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe("UNAUTHENTICATED");
  });
});
