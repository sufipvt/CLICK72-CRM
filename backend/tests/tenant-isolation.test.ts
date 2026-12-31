import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { SYSTEM_ROLE_PERMISSIONS, type SystemRoleKey } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import { app } from "../src/app";
import { STEP_UP_SUFFIX } from "../src/middleware/access";
import {
  type ApiError,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  markSteppedUp,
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
  // A non-manager member of a team the manager runs, so every role with user.view is in scope (D-028).
  "members/{id}": (t) =>
    firstId(
      `SELECT tu.id FROM tenant_users tu JOIN team_members tm ON tm.tenant_user_id = tu.id
       WHERE tu.tenant_id = $1 AND NOT tm.is_manager ORDER BY tu.id`,
      t,
    ),
  "invitations/{id}": (t) => firstId("SELECT id FROM invitations WHERE tenant_id = $1 ORDER BY id", t),
  "teams/{id}": (t) => firstId("SELECT id FROM teams WHERE tenant_id = $1 ORDER BY name", t),
  "leads/{id}": (t) =>
    firstId("SELECT id FROM leads WHERE tenant_id = $1 AND archived_at IS NULL ORDER BY lead_number", t),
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

/**
 * A valid body for every write route with a record param, keyed "<METHOD> <path>". Mandatory like FIXTURES:
 * a missing row fails the suite. The cross-business tests send these, so the call gets past body validation
 * and the record check itself must answer 404 (with `{}` a 422 would hide it). Routes that take no body
 * list `{}`. The permission matrix keeps sending `{}`, so it never changes Demo data.
 */
const SAMPLE_BODIES: Record<string, unknown> = {
  "PATCH /api/v1/t/{tenantId}/lost-reasons/{id}": { label: "Isolation probe" },
  "PATCH /api/v1/t/{tenantId}/lead-sources/{id}": { name: "Isolation probe" },
  "PATCH /api/v1/t/{tenantId}/members/{id}": { roleKey: "salesperson" },
  "POST /api/v1/t/{tenantId}/members/{id}/deactivate": { handoverUserId: null },
  "POST /api/v1/t/{tenantId}/members/{id}/reactivate": {},
  "POST /api/v1/t/{tenantId}/invitations/{id}/resend": {},
  "POST /api/v1/t/{tenantId}/invitations/{id}/revoke": {},
  "PATCH /api/v1/t/{tenantId}/teams/{id}": { name: "Isolation probe" },
  "PUT /api/v1/t/{tenantId}/teams/{id}/members": { members: [] },
};

const routeKey = (route: DocumentedRoute) => `${route.method} ${route.path}`;
const needsSampleBody = (route: DocumentedRoute) => route.method !== "GET" && recordParams(route.path).length > 0;

const send = (route: DocumentedRoute, url: string, cookie: string, sample = false) =>
  callJson<ApiError>(route.method, url, {
    cookie,
    body: route.method === "GET" ? undefined : ((sample && SAMPLE_BODIES[routeKey(route)]) ?? {}),
  });

/** What is wrong with a cross-business answer, or null when it is a clean 404. */
function crossBusinessProblem(route: DocumentedRoute, res: { status: number; text: string }): string | null {
  if (res.status === 422) {
    return `${routeKey(route)} → 422: body validation ran, the record check never did (fix its SAMPLE_BODIES row)`;
  }
  if (res.status !== 404 || leaks(res.text).length > 0) {
    return `${routeKey(route)} → ${res.status} ${leaks(res.text).join(",")}`;
  }
  return null;
}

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
  // Step-up routes (D-029) are stepped up in the database, not via /me/step-up, so the 5-minute window never
  // decides this suite. Without it the record checks behind step-up would never run.
  for (const cookie of Object.values(cookies)) await markSteppedUp(admin, cookie as string, "now() + interval '1 day'");

  // Anything that would show Demo Business data leaked into a response.
  const { rows } = await admin.query<{ id: string }>(
    `SELECT id::text FROM lost_reasons WHERE tenant_id = $1 UNION ALL SELECT id::text FROM lead_sources WHERE tenant_id = $1
     UNION ALL SELECT id::text FROM teams WHERE tenant_id = $1 UNION ALL SELECT id::text FROM tenant_users WHERE tenant_id = $1
     UNION ALL SELECT id::text FROM invitations WHERE tenant_id = $1 UNION ALL SELECT id::text FROM leads WHERE tenant_id = $1
     UNION ALL SELECT u.email FROM users u JOIN tenant_users tu ON tu.user_id = u.id WHERE tu.tenant_id = $1`,
    [demoId],
  );
  demoMarkers = [demoId, "Demo", ...rows.map((r) => r.id)];
});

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

  test("every write route with a record param has a sample body, and no row is stale", () => {
    const missing = routes.filter((r) => needsSampleBody(r) && !(routeKey(r) in SAMPLE_BODIES)).map(routeKey);
    expect(missing).toEqual([]);
    const known = new Set(routes.filter(needsSampleBody).map(routeKey));
    expect(Object.keys(SAMPLE_BODIES).filter((k) => !known.has(k))).toEqual([]);
  });

  test("Second Business owner, Demo Business tenant id → 404 on every route, no Demo data", async () => {
    const wrong: string[] = [];
    for (const route of routes) {
      const res = await send(route, await urlFor(route, demoId, demoId), cookies.secondOwner as string, true);
      const problem = crossBusinessProblem(route, res);
      if (problem) wrong.push(problem);
    }
    expect(wrong).toEqual([]);
  });

  test("Second Business owner, own tenant id with Demo record ids → 404, no Demo data", async () => {
    const wrong: string[] = [];
    for (const route of routes.filter((r) => recordParams(r.path).length > 0)) {
      const res = await send(route, await urlFor(route, secondId, demoId), cookies.secondOwner as string, true);
      const problem = crossBusinessProblem(route, res);
      if (problem) wrong.push(problem);
    }
    expect(wrong).toEqual([]);
  });
});

describe("permission matrix: SYSTEM_ROLE_PERMISSIONS against every marked route", () => {
  const roles = Object.keys(SYSTEM_ROLE_PERMISSIONS) as SystemRoleKey[];

  test("a role without the key gets 403; a role with it (or any member on member routes) gets through", async () => {
    const wrong: string[] = [];
    for (const route of routes) {
      const marker = typeof route.access === "string" ? route.access.replace(STEP_UP_SUFFIX, "") : "";
      const key = marker.startsWith("permission:") ? marker.slice(11) : null;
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
  });
});

describe("member scope inside one business (members.policy.ts, D-028)", () => {
  const ownerMembership = seedId("8001", "member", 1);
  const salesTwo = seedId("8001", "member", 4);

  test("a Demo manager can't read a Demo member outside their teams: 404", async () => {
    const outside = await callJson<ApiError>("GET", `/api/v1/t/${demoId}/members/${ownerMembership}`, {
      cookie: cookies.manager,
    });
    expect(outside.status).toBe(404);
    const inside = await callJson("GET", `/api/v1/t/${demoId}/members/${salesTwo}`, { cookie: cookies.manager });
    expect(inside.status).toBe(200);
  });

  test("a Demo salesperson gets 403 on the list and on another member", async () => {
    const list = await callJson<ApiError>("GET", `/api/v1/t/${demoId}/members`, { cookie: cookies.salesperson });
    expect(list.status).toBe(403);
    const other = await callJson<ApiError>("GET", `/api/v1/t/${demoId}/members/${salesTwo}`, {
      cookie: cookies.salesperson,
    });
    expect(other.status).toBe(403);
  });
});

describe("lead scope inside one business (leads.policy.ts, D-032)", () => {
  const salesOneLead = seedId("8001", "lead", 1);
  const salesTwoLead = seedId("8001", "lead", 3);
  const outsideTeamLead = seedId("8001", "lead", 5); // assigned to MFA_USER, not in Sales Team
  const unassignedLead = seedId("8001", "lead", 6);

  test("salesperson A can open own lead (200) but not salesperson B's lead or unassigned (404)", async () => {
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesOneLead}`, { cookie: cookies.salesperson })).status,
    ).toBe(200);
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesTwoLead}`, { cookie: cookies.salesperson })).status,
    ).toBe(404);
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${unassignedLead}`, { cookie: cookies.salesperson })).status,
    ).toBe(404);
  });

  test("manager can open team leads and unassigned leads (200), but not leads outside managed teams (404)", async () => {
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesTwoLead}`, { cookie: cookies.manager })).status,
    ).toBe(200);
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${unassignedLead}`, { cookie: cookies.manager })).status,
    ).toBe(200);
    expect(
      (await callJson("GET", `/api/v1/t/${demoId}/leads/${outsideTeamLead}`, { cookie: cookies.manager })).status,
    ).toBe(404);
  });

  test("archived leads return 404 for manager/salesperson and 200 for owner (lead.restore)", async () => {
    await admin.query("UPDATE leads SET archived_at = now() WHERE id = $1", [salesOneLead]);
    try {
      expect(
        (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesOneLead}`, { cookie: cookies.salesperson })).status,
      ).toBe(404);
      expect(
        (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesOneLead}`, { cookie: cookies.manager })).status,
      ).toBe(404);
      expect(
        (await callJson("GET", `/api/v1/t/${demoId}/leads/${salesOneLead}`, { cookie: cookies.owner })).status,
      ).toBe(200);
    } finally {
      await admin.query("UPDATE leads SET archived_at = NULL WHERE id = $1", [salesOneLead]);
    }
  });
});
