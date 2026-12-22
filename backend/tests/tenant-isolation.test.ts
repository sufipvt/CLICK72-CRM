import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_ROLE_PERMISSIONS, type SystemRoleKey } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import { app } from "../src/app";
import {
  type ApiError,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  SECOND_OWNER,
  signedIn,
} from "./helpers/auth";
import { type DocumentedRoute, TENANT_PREFIX, tenantRoutes } from "./helpers/route-audit";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

/**
 * Tenant-isolation suite (docs/04 §3.2, D-026). Built from the OpenAPI document: every route under
 * /api/v1/t/{tenantId} is called, so a new route is covered the day it is added. Nothing here may be skipped.
 */

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
let admin: Client;

/**
 * How to get a real record id for each path param, keyed by "<segment before it>/{param}".
 * A route with a param missing here fails the suite: add the row when you add the route.
 */
const FIXTURES: Record<string, (tenantId: string) => Promise<string>> = {
  "lost-reasons/{id}": (t) => firstId("SELECT id FROM lost_reasons WHERE tenant_id = $1 ORDER BY sort_order", t),
  "lead-sources/{id}": (t) => firstId("SELECT id FROM lead_sources WHERE tenant_id = $1 ORDER BY name", t),
};

async function firstId(sql: string, tenantId: string): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(`${sql} LIMIT 1`, [tenantId]);
  if (!rows[0]) throw new Error(`No fixture row for ${sql}`);
  return rows[0].id;
}

/** "{tenantId}" plus every other param, e.g. ["lost-reasons/{id}"]. */
function recordParams(path: string): string[] {
  return [...path.slice(TENANT_PREFIX.length).matchAll(/([^/]+)\/(\{[^}]+\})/g)].map((m) => `${m[1]}/${m[2]}`);
}

/** The route's URL with `tenantId` in the path and record ids taken from `recordsOf`'s business. */
async function urlFor(route: DocumentedRoute, tenantId: string, recordsOf: string): Promise<string> {
  let url = route.path.replace("{tenantId}", tenantId);
  for (const key of recordParams(route.path)) {
    const fixture = FIXTURES[key];
    if (!fixture) throw new Error(`No isolation fixture for ${key} (${route.method} ${route.path})`);
    url = url.replace(key, key.replace(/\{[^}]+\}/, await fixture(recordsOf)));
  }
  return url;
}

const send = (route: DocumentedRoute, url: string, cookie: string) =>
  callJson<ApiError>(route.method, url, { cookie, body: route.method === "GET" ? undefined : {} });

let routes: DocumentedRoute[];
let demoMarkers: string[];
const cookies: Partial<Record<SystemRoleKey | "secondOwner", string>> = {};

beforeAll(async () => {
  admin = await connectAdminClient();
  await freshSeed(admin);
  routes = tenantRoutes(app);
  cookies.owner = await signedIn(DEMO_OWNER);
  cookies.manager = await signedIn(DEMO_MANAGER);
  cookies.salesperson = await signedIn(DEMO_SALES);
  cookies.secondOwner = await signedIn(SECOND_OWNER);

  // Anything that would show Demo Business data leaked into a response.
  const { rows } = await admin.query<{ id: string }>(
    `SELECT id::text FROM lost_reasons WHERE tenant_id = $1 UNION ALL SELECT id::text FROM lead_sources WHERE tenant_id = $1
     UNION ALL SELECT id::text FROM teams WHERE tenant_id = $1 UNION ALL SELECT id::text FROM tenant_users WHERE tenant_id = $1`,
    [demoId],
  );
  demoMarkers = [demoId, "Demo", ...rows.map((r) => r.id)];
}, 30_000);

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

function leaks(text: string): string[] {
  return demoMarkers.filter((m) => text.includes(m));
}

describe("tenant isolation: built from the OpenAPI route list", () => {
  test("there are business routes, and every path param has a fixture", () => {
    expect(routes.length).toBeGreaterThanOrEqual(7);
    const missing = routes.flatMap((r) =>
      recordParams(r.path)
        .filter((k) => !FIXTURES[k])
        .map((k) => `${r.path}: ${k}`),
    );
    expect(missing).toEqual([]);
  });

  test("Second Business owner, Demo Business tenant id → 404 on every route, no Demo data", async () => {
    const wrong: string[] = [];
    for (const route of routes) {
      const res = await send(route, await urlFor(route, demoId, demoId), cookies.secondOwner as string);
      if (res.status !== 404 || leaks(res.text).length > 0) {
        wrong.push(`${route.method} ${route.path} → ${res.status} ${leaks(res.text).join(",")}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);

  test("Second Business owner, own tenant id with Demo record ids → 404, no Demo data", async () => {
    const wrong: string[] = [];
    for (const route of routes.filter((r) => recordParams(r.path).length > 0)) {
      const res = await send(route, await urlFor(route, secondId, demoId), cookies.secondOwner as string);
      if (res.status !== 404 || leaks(res.text).length > 0) {
        wrong.push(`${route.method} ${route.path} → ${res.status} ${leaks(res.text).join(",")}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);
});

describe("permission matrix: SYSTEM_ROLE_PERMISSIONS against every marked route", () => {
  const roles = Object.keys(SYSTEM_ROLE_PERMISSIONS) as SystemRoleKey[];

  test("a role without the key gets 403; a role with it (or any member on member routes) gets through", async () => {
    const wrong: string[] = [];
    for (const route of routes) {
      const key =
        typeof route.access === "string" && route.access.startsWith("permission:") ? route.access.slice(11) : null;
      for (const role of roles) {
        const allowed = key === null || (SYSTEM_ROLE_PERMISSIONS[role] as readonly string[]).includes(key);
        const res = await send(route, await urlFor(route, demoId, demoId), cookies[role] as string);
        const ok = allowed
          ? ![401, 403, 404].includes(res.status)
          : res.status === 403 && res.body.error.code === "FORBIDDEN";
        if (!ok) wrong.push(`${role} ${route.method} ${route.path} (${route.access}) → ${res.status}`);
      }
    }
    expect(wrong).toEqual([]);
  }, 30_000);
});
