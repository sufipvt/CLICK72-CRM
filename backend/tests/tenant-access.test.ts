import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import {
  type ApiError,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  freshSeed,
  SECOND_OWNER,
  signedIn,
  userId,
} from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// requireTenant (docs/04 §3, D-026): who gets into a business, and what each business status allows.

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
let admin: Client;
let owner: string;

const setStatus = (status: string) =>
  admin.query("UPDATE tenants SET status = $1, closed_at = CASE WHEN $1 = 'closed' THEN now() END WHERE id = $2", [
    status,
    demoId,
  ]);
const get = (cookie: string, tenantId = demoId) => callJson<ApiError>("GET", `/api/v1/t/${tenantId}`, { cookie });
const patch = (cookie: string) =>
  callJson<ApiError>("PATCH", `/api/v1/t/${demoId}`, { cookie, body: { name: "Renamed" } });

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
}, 20_000); // seeding hashes a password and signing in checks one: slow on purpose

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("requireTenant: who gets in", () => {
  test("every way of not belonging gives the same 404", async () => {
    const outsider = await signedIn(SECOND_OWNER);
    const notMember = await get(outsider);
    const badUuid = await get(owner, "not-a-uuid");
    const unknown = await get(owner, "019b0000-0000-7000-8009-000100000001");

    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE tenant_id = $1 AND user_id = $2", [
      demoId,
      await userId(admin, DEMO_MANAGER),
    ]);
    const manager = await signedIn(DEMO_MANAGER);
    const deactivated = await get(manager);

    await setStatus("closed");
    const closed = await get(owner);

    const shapes = [notMember, badUuid, unknown, deactivated, closed].map((r) => {
      expect(r.status).toBe(404);
      const { requestId: _, ...rest } = r.body.error;
      return rest;
    });
    for (const s of shapes) expect(s).toEqual({ code: "NOT_FOUND", message: shapes[0]?.message ?? "" });
  });

  test("a member deactivated while signed in is shut out on the next request", async () => {
    const manager = await signedIn(DEMO_MANAGER);
    expect((await get(manager)).status).toBe(200);
    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE tenant_id = $1 AND user_id = $2", [
      demoId,
      await userId(admin, DEMO_MANAGER),
    ]);
    expect((await get(manager)).status).toBe(404);
  });

  test("a member of two businesses reaches each with its own role", async () => {
    await admin.query(
      "INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status, joined_at) SELECT $1, $2, $3, id, 'active', now() FROM roles WHERE tenant_id IS NULL AND key = 'salesperson'",
      [Bun.randomUUIDv7(), secondId, await userId(admin, DEMO_OWNER)],
    );
    expect((await get(owner, secondId)).status).toBe(200);
    // Owner in Demo, salesperson in Second: the permission comes from the role in the business in the URL.
    expect((await patch(owner)).status).toBe(200);
    const inSecond = await callJson<ApiError>("PATCH", `/api/v1/t/${secondId}`, { cookie: owner, body: { name: "X" } });
    expect(inSecond.status).toBe(403);
  });
});

describe("requireTenant: business status", () => {
  for (const status of ["trial", "active", "past_due"]) {
    test(`${status}: reads and writes work`, async () => {
      await setStatus(status);
      expect((await get(owner)).status).toBe(200);
      expect((await patch(owner)).status).toBe(200);
    });
  }

  test("suspended: 403 TENANT_SUSPENDED for reads and writes", async () => {
    await setStatus("suspended");
    for (const res of [await get(owner), await patch(owner)]) {
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("TENANT_SUSPENDED");
    }
  });

  test("read_only: reads work, writes get 403 TENANT_READ_ONLY and change nothing", async () => {
    await setStatus("read_only");
    expect((await get(owner)).status).toBe(200);
    const res = await patch(owner);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("TENANT_READ_ONLY");
    const { rows } = await admin.query("SELECT name FROM tenants WHERE id = $1", [demoId]);
    expect(rows[0].name).toBe("Demo Business");
  });

  test("a suspended business still answers 404 to someone outside it", async () => {
    await setStatus("suspended");
    expect((await get(await signedIn(SECOND_OWNER))).status).toBe(404);
  });
});
