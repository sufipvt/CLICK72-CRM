import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { SYSTEM_ROLE_PERMISSIONS } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import { asIdentity, withTenant } from "../src/lib/db";
import type { MeResponse } from "../src/modules/me/me.schemas";
import { call, DEMO_MANAGER, DEMO_OWNER, freshSeed, SECOND_OWNER, signedIn, userId } from "./helpers/auth";
import { connectAdminClient, resetTestTables, systemRoleId } from "./helpers/test-db";

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
let admin: Client;

async function meAs(email: string): Promise<MeResponse> {
  const res = await call("GET", "/api/v1/me", { cookie: await signedIn(email) });
  expect(res.status).toBe(200);
  return (await res.json()) as MeResponse;
}

/** Adds `email` to Second Business as a salesperson. */
async function joinSecondBusiness(email: string) {
  await admin.query(
    "INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status, joined_at) VALUES ($1, $2, $3, $4, 'active', now())",
    [Bun.randomUUIDv7(), secondId, await userId(admin, email), await systemRoleId(admin, "salesperson")],
  );
}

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

describe("GET /api/v1/me", () => {
  test("returns the user and their membership with role, permissions, timezone and country", async () => {
    const body = await meAs(DEMO_OWNER);
    expect(body).toEqual({
      user: {
        id: await userId(admin, DEMO_OWNER),
        name: "Demo Owner",
        email: DEMO_OWNER,
        emailVerified: true,
        mfaEnabled: false,
      },
      memberships: [
        {
          tenantId: demoId,
          tenantName: "Demo Business",
          role: "owner",
          permissions: [...SYSTEM_ROLE_PERMISSIONS.owner].sort(),
          timezone: "Asia/Kolkata",
          country: "IN",
        },
      ],
    });
  });

  test("a Second Business user never sees Demo Business", async () => {
    const body = await meAs(SECOND_OWNER);
    expect(body.memberships.map((m) => m.tenantId)).toEqual([secondId]);
    expect(JSON.stringify(body)).not.toContain(demoId);
    expect(JSON.stringify(body)).not.toContain("Demo Business");
  });

  test("someone in two businesses sees both, sorted by name, each with its own role", async () => {
    await joinSecondBusiness(DEMO_MANAGER);
    const body = await meAs(DEMO_MANAGER);
    expect(body.memberships.map((m) => [m.tenantName, m.role])).toEqual([
      ["Demo Business", "manager"],
      ["Second Business", "salesperson"],
    ]);
  });

  test("a deactivated membership is left out", async () => {
    await joinSecondBusiness(DEMO_MANAGER);
    await admin.query(
      "UPDATE tenant_users SET status = 'deactivated', deactivated_at = now() WHERE tenant_id = $1 AND user_id = $2",
      [secondId, await userId(admin, DEMO_MANAGER)],
    );
    const body = await meAs(DEMO_MANAGER);
    expect(body.memberships.map((m) => m.tenantName)).toEqual(["Demo Business"]);
  });

  test("a closed business is left out; a suspended one is still listed", async () => {
    await joinSecondBusiness(DEMO_MANAGER);
    await admin.query("UPDATE tenants SET status = 'closed', closed_at = now() WHERE id = $1", [secondId]);
    expect((await meAs(DEMO_MANAGER)).memberships.map((m) => m.tenantName)).toEqual(["Demo Business"]);

    await admin.query("UPDATE tenants SET status = 'suspended', closed_at = NULL WHERE id = $1", [secondId]);
    expect((await meAs(DEMO_MANAGER)).memberships.map((m) => m.tenantName)).toEqual([
      "Demo Business",
      "Second Business",
    ]);
  });

  test("an unverified email is reported as emailVerified: false", async () => {
    await admin.query("UPDATE users SET email_verified_at = NULL WHERE email = $1", [DEMO_OWNER]);
    expect((await meAs(DEMO_OWNER)).user.emailVerified).toBe(false);
  });

  test("a user with no business gets an empty list", async () => {
    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE user_id = $1", [
      await userId(admin, DEMO_MANAGER),
    ]);
    expect((await meAs(DEMO_MANAGER)).memberships).toEqual([]);
  });
});

describe("tenant_users_self_select policy (RLS)", () => {
  test("inside withTenant for Demo Business, a Second Business user's memberships stay invisible", async () => {
    const secondUser = await userId(admin, SECOND_OWNER);
    const rows = await withTenant({ tenantId: demoId, userId: secondUser }, (tx) =>
      tx.tenantUser.findMany({ where: { userId: secondUser } }),
    );
    expect(rows).toEqual([]);
    // And withTenant still shows only Demo Business rows in general.
    const all = await withTenant({ tenantId: demoId, userId: secondUser }, (tx) => tx.tenantUser.findMany());
    expect(all.every((m) => m.tenantId === demoId)).toBe(true);
  });

  test("asIdentity shows a user only their own rows, and nothing without a user id", async () => {
    const owner = await userId(admin, DEMO_OWNER);
    const mine = await asIdentity((tx) => tx.tenantUser.findMany(), { userId: owner });
    expect(mine.map((m) => [m.userId, m.tenantId])).toEqual([[owner, demoId]]);

    expect(await asIdentity((tx) => tx.tenantUser.findMany())).toEqual([]);
    // Tenants, roles of businesses and leads are not reachable from the identity context.
    expect(await asIdentity((tx) => tx.tenant.findMany(), { userId: owner })).toEqual([]);
  });

  test("the policy is read-only and for c72_app only", async () => {
    const { rows } = await admin.query(
      "SELECT cmd, roles::text[] AS roles FROM pg_policies WHERE tablename = 'tenant_users' AND policyname = 'tenant_users_self_select'",
    );
    expect(rows).toEqual([{ cmd: "SELECT", roles: ["c72_app"] }]);
  });

  test("app_user_id() is NULL for an empty or missing setting, like app_tenant_id()", async () => {
    await admin.query("BEGIN");
    try {
      expect((await admin.query("SELECT app_user_id() AS id")).rows[0].id).toBeNull();
      await admin.query("SELECT set_config('app.user_id', '', true)");
      expect((await admin.query("SELECT app_user_id() AS id")).rows[0].id).toBeNull();
    } finally {
      await admin.query("ROLLBACK");
    }
  });
});
