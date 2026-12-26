import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_STAFF_EMAIL, SEED_TENANT_IDS } from "../scripts/seed";
import { app } from "../src/app";
import { env } from "../src/config/env";
import { getSessionCookieName } from "../src/lib/cookies";
import { parseIpAllowlist } from "../src/lib/ip-allowlist";
import { call, DEMO_OWNER, freshSeed, SEED_PASSWORD, signedIn } from "./helpers/auth";
import { staffCall, staffLogin, staffSignedIn } from "./helpers/platform";
import { documentedRoutes, PLATFORM_PREFIX } from "./helpers/route-audit";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Staff and customers can never stand in for each other (docs/04 §4, D-030).

const [demoId] = SEED_TENANT_IDS as [string];
let admin: Client;

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("sessions can't be swapped", () => {
  const withCookie = async (path: string, name: string, token: string) =>
    (await call("GET", path, { headers: { Cookie: `${name}=${token}` } })).status;

  test("a customer session never opens a staff route, under either cookie name", async () => {
    const token = await signedIn(DEMO_OWNER);
    expect(await withCookie("/api/v1/me", getSessionCookieName("app"), token)).toBe(200);
    for (const kind of ["app", "admin"] as const) {
      expect(await withCookie("/api/v1/platform/me", getSessionCookieName(kind), token)).toBe(401);
    }
  });

  test("a staff session never opens a customer or business route, under either cookie name", async () => {
    const token = await staffSignedIn(admin);
    expect(await withCookie("/api/v1/platform/me", getSessionCookieName("admin"), token)).toBe(200);
    for (const kind of ["app", "admin"] as const) {
      for (const path of ["/api/v1/me", `/api/v1/t/${demoId}`, `/api/v1/t/${demoId}/members`]) {
        expect(await withCookie(path, getSessionCookieName(kind), token)).toBe(401);
      }
    }
  });

  test("a customer with a staff member's email gets nothing from staff login with their own password", async () => {
    await admin.query("UPDATE users SET email = $1 WHERE email = $2", [SEED_STAFF_EMAIL, DEMO_OWNER]);
    await admin.query("UPDATE platform_admins SET password_hash = $1", [await Bun.password.hash("another-password")]);
    const { res, token } = await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD);
    expect(res.status).toBe(401);
    expect(token).toBeNull();
    expect((await admin.query("SELECT 1 FROM platform_sessions")).rows).toEqual([]);
    // Their customer account is untouched by the staff failure.
    expect(await withCookie("/api/v1/me", getSessionCookieName("app"), await signedIn(SEED_STAFF_EMAIL))).toBe(200);
  });
});

describe("X-Robots-Tag", () => {
  test("is on every staff response, errors included, and not on customer ones", async () => {
    const cookie = await staffSignedIn(admin);
    const responses: [number, Response][] = [
      [200, await staffCall("GET", "/me", { cookie })],
      [401, await staffCall("GET", "/me")],
      [403, await staffCall("POST", "/auth/logout", { cookie, client: false })],
      [404, await staffCall("GET", "/nothing-here", { cookie })],
      [422, await staffCall("POST", "/auth/login", { body: {} })],
      [204, await staffCall("POST", "/auth/logout", { cookie })],
    ];
    for (let i = 0; i < 5; i++) await staffLogin(SEED_STAFF_EMAIL, "wrong-password");
    responses.push([429, (await staffLogin()).res]);
    for (const [status, res] of responses) {
      expect(res.status).toBe(status);
      expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
    }
    expect((await call("GET", "/api/v1/me")).headers.get("X-Robots-Tag")).toBeNull();
  });
});

describe("PLATFORM_IP_ALLOWLIST", () => {
  afterEach(() => {
    env.PLATFORM_IP_ALLOWLIST = null;
  });

  test("listed addresses and ranges get in; any other gets 404 on every staff route, before anything is checked", async () => {
    env.PLATFORM_IP_ALLOWLIST = parseIpAllowlist("203.0.113.7, 198.51.100.0/24,2001:db8::/32");
    for (const ip of ["203.0.113.7", "198.51.100.200", "::ffff:198.51.100.200", "2001:db8::5"]) {
      expect((await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD, { ip })).res.status).toBe(200);
    }
    const routes = documentedRoutes(app).filter((r) => r.path.startsWith(PLATFORM_PREFIX));
    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const ip of ["203.0.113.8", "2001:db9::5", "unknown"]) {
      for (const { method, path } of routes) {
        const res = await call(method, path, { ip, body: method === "GET" ? undefined : {} });
        expect(`${method} ${path} ${res.status}`).toBe(`${method} ${path} 404`);
        expect(res.headers.get("X-Robots-Tag")).toBe("noindex, nofollow");
      }
      // Customers are not affected.
      expect((await call("GET", "/api/v1/me", { ip })).status).toBe(401);
    }
  });

  test("empty means off; a bad entry is refused, so a typo never opens the list", () => {
    expect(parseIpAllowlist("")).toBeNull();
    expect(parseIpAllowlist(" , ")).toBeNull();
    for (const bad of ["office", "10.0.0.0/33", "10.0.0.0/", "10.0.0.0/8/8", "10.0.0", "2001:db8::/129", "1.2.3.4,x"]) {
      expect(() => parseIpAllowlist(bad)).toThrow("is not an IP address or CIDR range");
    }
  });
});
