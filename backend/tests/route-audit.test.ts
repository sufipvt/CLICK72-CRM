import { describe, expect, test } from "bun:test";
import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { app } from "../src/app";
import { access, isKnownAccess, isTenantAccess } from "../src/middleware/access";
import { call } from "./helpers/auth";
import { documentedAccess, documentedRoutes, routeAccessProblems } from "./helpers/route-audit";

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

  test("the step 1.2 business routes carry the expected markers", () => {
    const levels = documentedAccess(app);
    expect(levels.get("GET /api/v1/t/{tenantId}")).toBe("member");
    expect(levels.get("PATCH /api/v1/t/{tenantId}")).toBe("permission:settings.manage");
    for (const res of ["lost-reasons", "lead-sources"]) {
      expect(levels.get(`GET /api/v1/t/{tenantId}/${res}`)).toBe("member");
      expect(levels.get(`POST /api/v1/t/{tenantId}/${res}`)).toBe("permission:settings.manage");
      expect(levels.get(`PATCH /api/v1/t/{tenantId}/${res}/{id}`)).toBe("permission:settings.manage");
    }
  });

  test("the step 1.5 step-up routes carry the +step-up marker, and only a known base takes it", () => {
    const levels = documentedAccess(app);
    expect(levels.get("PATCH /api/v1/t/{tenantId}/members/{id}")).toBe("permission:user.change_role+step-up");
    expect(levels.get("POST /api/v1/t/{tenantId}/members/{id}/deactivate")).toBe("permission:user.deactivate+step-up");
    expect(levels.get("POST /api/v1/me/mfa/disable")).toBe("session+step-up");
    expect(levels.get("POST /api/v1/me/mfa/recovery-codes")).toBe("session+step-up");
    expect(levels.get("POST /api/v1/auth/mfa")).toBe("session-or-mfa-pending");
    expect(isKnownAccess("public+step-up")).toBe(false);
    expect(isKnownAccess("session-or-mfa-pending+step-up")).toBe(false);
    expect(isKnownAccess("permission:lead.fly+step-up")).toBe(false);
    expect(isKnownAccess("session+stepup")).toBe(false);
    expect(isTenantAccess("permission:user.deactivate+step-up")).toBe(true);
    expect(isTenantAccess("session+step-up")).toBe(false);
  });

  test("the step 1.6 staff routes carry the platform markers, and step-up does not apply to them", () => {
    const levels = documentedAccess(app);
    expect(levels.get("POST /api/v1/platform/auth/login")).toBe("public");
    expect(levels.get("POST /api/v1/platform/auth/mfa")).toBe("platform-or-mfa-pending");
    expect(levels.get("POST /api/v1/platform/auth/logout")).toBe("platform-or-mfa-pending");
    expect(levels.get("GET /api/v1/platform/me")).toBe("platform");
    expect(isKnownAccess("platform+step-up")).toBe(false);
  });

  test("staff routes must use a platform marker, and only they may", () => {
    const probe = new OpenAPIHono();
    const route = (marker: Record<string, unknown>, path: string) =>
      probe.openapi(createRoute({ ...marker, method: "post", path, responses: ok }), (c) => c.text(""));
    route(access.public(), "/api/v1/platform/auth/login");
    route(access.platform(), "/api/v1/platform/fine");
    route(access.public(), "/api/v1/platform/open");
    route(access.session(), "/api/v1/platform/customer");
    route(access.platform(), "/api/v1/elsewhere");
    route(access.platformOrMfaPending(), "/api/v1/t/{tenantId}/x");
    expect(routeAccessProblems(probe)).toEqual([
      "POST /api/v1/elsewhere is marked platform but is not under /api/v1/platform/",
      "POST /api/v1/platform/customer is a staff route but is marked session (use access.platform())",
      "POST /api/v1/platform/open is a staff route but is marked public (use access.platform())",
      "POST /api/v1/t/{tenantId}/x is a business route but is marked platform-or-mfa-pending (use access.member() or access.permission())",
      "POST /api/v1/t/{tenantId}/x is marked platform-or-mfa-pending but is not under /api/v1/platform/",
    ]);
  });

  test("an OpenAPI route without a marker makes the audit fail", () => {
    const probe = new OpenAPIHono();
    probe.openapi(createRoute({ ...access.public(), method: "get", path: "/fine", responses: ok }), (c) => c.text(""));
    probe.openapi(createRoute({ method: "get", path: "/forgot/{id}", responses: ok }), (c) => c.text(""));
    expect(routeAccessProblems(probe)).toEqual([
      "GET /forgot/{id} has no access marker (spread access.public(), access.session(), … into createRoute)",
    ]);
  });

  test("business routes must use member/permission, and only they may", () => {
    const probe = new OpenAPIHono();
    const route = (marker: Record<string, unknown>, path: string) =>
      probe.openapi(createRoute({ ...marker, method: "get", path, responses: ok }), (c) => c.text(""));
    route(access.session(), "/api/v1/t/{tenantId}/x");
    route(access.public(), "/api/v1/t/{tenantId}");
    route(access.member(), "/api/v1/elsewhere");
    route({ "x-c72-access": "permission:lead.fly" }, "/api/v1/t/{tenantId}/y");
    expect(routeAccessProblems(probe)).toEqual([
      "GET /api/v1/elsewhere is marked member but has no /api/v1/t/{tenantId} in its path",
      "GET /api/v1/t/{tenantId} is a business route but is marked public (use access.member() or access.permission())",
      "GET /api/v1/t/{tenantId}/x is a business route but is marked session (use access.member() or access.permission())",
      "GET /api/v1/t/{tenantId}/y has no access marker (spread access.public(), access.session(), … into createRoute)",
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

  // The marker must also do its job. Built from the document, so every new route is covered.
  test("every route that is not public answers 401 without a session", async () => {
    const protectedRoutes = documentedRoutes(app).filter((r) => r.access !== "public");
    expect(protectedRoutes.length).toBeGreaterThan(5);
    const wrong: string[] = [];
    for (const { method, path } of protectedRoutes) {
      const url = path.replace(/\{[^}]+\}/g, () => crypto.randomUUID());
      const res = await call(method, url, { body: method === "GET" ? undefined : {} });
      const body = (await res.json()) as { error?: { code: string } };
      if (res.status !== 401 || body.error?.code !== "UNAUTHENTICATED") wrong.push(`${method} ${path} → ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });
});
