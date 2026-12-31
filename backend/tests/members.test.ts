import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import { db } from "../src/lib/db";
import { AppError } from "../src/lib/errors";
import { uuidv7 } from "../src/lib/time";
import type { TenantAccess } from "../src/middleware/request-id";
import {
  deactivateMember,
  LAST_OWNER_MESSAGE,
  lastOwnerGuard,
  updateMember,
} from "../src/modules/members/members.service";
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
import { connectAdminClient, resetTestTables, systemRoleId } from "./helpers/test-db";

// Members (step 1.4, D-028). Writes go through the real routes (c72_app via db.withTenant), so the
// team_members DELETE grant is exercised; the admin client only sets up and reads back.

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
const m = (n: number) => seedId("8001", "member", n);
const OWNER = m(1);
const MANAGER = m(2);
const SALES1 = m(3);
const SALES2 = m(4);
/** The seed's two-step-login salesperson (step 1.5), in no team. */
const MFA_USER = m(5);
const TEAM = seedId("8001", "team");
const base = `/api/v1/t/${demoId}/members`;
const META = { ip: null, userAgent: null, requestId: "members-test" };

/**
 * An owner context for membership `n`, whatever its role in the DB. The API can't produce a second caller
 * who acts on the last owner (the only one with user.change_role is that owner, refused as "yourself"), so
 * the 409 guard is checked by calling the service as such a caller.
 */
const ownerCtx = (n: number): TenantAccess => ({
  tenantId: demoId,
  userId: seedId("8001", "user", n),
  membershipId: m(n),
  roleKey: "owner",
  permissions: [],
  timezone: "Asia/Kolkata",
  defaultCountry: "IN",
});

interface Member {
  membershipId: string;
  role: string;
  status: string;
  teams: { id: string; name: string; isManager: boolean }[];
}
interface Page {
  items: Member[];
  nextCursor: string | null;
}

let admin: Client;
let owner: string;

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
  // Role change and deactivate need step-up (D-029); step-up itself has its own tests.
  await markSteppedUp(admin, owner);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

const ids = (page: Page) => page.items.map((i) => i.membershipId).sort();
const asError = (e: unknown) => e as AppError;

describe("member scope: list and detail", () => {
  test("owner sees everyone; manager their team plus themselves; salesperson gets 403", async () => {
    const all = await callJson<Page>("GET", base, { cookie: owner });
    expect(all.status).toBe(200);
    expect(ids(all.body)).toEqual([OWNER, MANAGER, SALES1, SALES2, MFA_USER].sort());
    expect(all.body.items.find((i) => i.membershipId === MANAGER)?.teams).toEqual([
      { id: TEAM, name: "Sales Team", isManager: true },
    ]);

    const manager = await signedIn(DEMO_MANAGER);
    const team = await callJson<Page>("GET", base, { cookie: manager });
    expect(ids(team.body)).toEqual([MANAGER, SALES1, SALES2].sort());
    expect((await callJson("GET", `${base}/${OWNER}`, { cookie: manager })).status).toBe(404);
    expect((await callJson("GET", `${base}/${SALES1}`, { cookie: manager })).status).toBe(200);

    // Out of the team → out of the manager's scope, in the list and in detail.
    await admin.query("DELETE FROM team_members WHERE tenant_user_id = $1", [SALES2]);
    expect((await callJson("GET", `${base}/${SALES2}`, { cookie: manager })).status).toBe(404);
    expect(ids((await callJson<Page>("GET", base, { cookie: manager })).body)).toEqual([MANAGER, SALES1].sort());

    const sales = await signedIn(DEMO_SALES);
    expect((await callJson("GET", base, { cookie: sales })).status).toBe(403);
    expect((await callJson("GET", `${base}/${SALES1}`, { cookie: sales })).status).toBe(403);
  });

  test("filters and a real cursor", async () => {
    const sales = await callJson<Page>("GET", `${base}?role=salesperson`, { cookie: owner });
    expect(ids(sales.body)).toEqual([SALES1, SALES2, MFA_USER].sort());
    const inTeam = await callJson<Page>("GET", `${base}?teamId=${TEAM}`, { cookie: owner });
    expect(inTeam.body.items).toHaveLength(3);
    const gone = await callJson<Page>("GET", `${base}?status=deactivated`, { cookie: owner });
    expect(gone.body.items).toEqual([]);

    const seen: string[] = [];
    let cursor: string | null = null;
    do {
      const page: { body: Page } = await callJson<Page>("GET", `${base}?limit=1${cursor ? `&cursor=${cursor}` : ""}`, {
        cookie: owner,
      });
      seen.push(...page.body.items.map((i) => i.membershipId));
      cursor = page.body.nextCursor;
    } while (cursor);
    expect(seen).toEqual([OWNER, MANAGER, SALES1, SALES2, MFA_USER]);
    expect((await callJson("GET", `${base}?cursor=bad`, { cookie: owner })).status).toBe(400);
  });
});

describe("PATCH /members/{id}", () => {
  test("changes a role, with an audit row", async () => {
    const res = await callJson<Member>("PATCH", `${base}/${SALES1}`, { cookie: owner, body: { roleKey: "manager" } });
    expect(res.status).toBe(200);
    expect(res.body.role).toBe("manager");
    const { rows } = await admin.query("SELECT metadata FROM audit_logs WHERE action = 'member.role_changed'");
    expect(rows[0]?.metadata).toEqual({ from: "salesperson", to: "manager" });
  });

  test("own role → 403, owner role → 422", async () => {
    const self = await callJson<ApiError>("PATCH", `${base}/${OWNER}`, { cookie: owner, body: { roleKey: "manager" } });
    expect(self.status).toBe(403);
    const grant = await callJson<ApiError>("PATCH", `${base}/${SALES1}`, { cookie: owner, body: { roleKey: "owner" } });
    expect(grant.status).toBe(422);
    expect(grant.body.error.fields?.[0]?.path).toBe("roleKey");
  });

  test("a second owner may demote the first; the last active owner can't be demoted (409)", async () => {
    await admin.query("UPDATE tenant_users SET role_id = $1 WHERE id = $2", [
      await systemRoleId(admin, "owner"),
      MANAGER,
    ]);
    const second = await signedIn(DEMO_MANAGER);
    await markSteppedUp(admin, second);
    const ok = await callJson<Member>("PATCH", `${base}/${OWNER}`, { cookie: second, body: { roleKey: "manager" } });
    expect(ok.status).toBe(200);
    expect(ok.body.role).toBe("manager");

    // MANAGER is now the only owner.
    const res = await updateMember(ownerCtx(3), MANAGER, { roleKey: "salesperson" }, META).catch((e) => e);
    expect(res).toBeInstanceOf(AppError);
    expect(asError(res).status).toBe(409);
    expect(asError(res).message).toBe(LAST_OWNER_MESSAGE);
  });

  test("the DB trigger is the backstop, mapped to the same 409", async () => {
    const managerRole = await systemRoleId(admin, "manager");
    const res = await lastOwnerGuard(
      db.withTenant({ tenantId: demoId }, (tx) =>
        tx.tenantUser.update({ where: { id: OWNER }, data: { roleId: managerRole } }),
      ),
    ).catch((e) => e);
    expect(res).toBeInstanceOf(AppError);
    expect(asError(res).status).toBe(409);
    expect(asError(res).message).toBe(LAST_OWNER_MESSAGE);
  });

  test("teams: replaced, manager flag kept, another business's team → 422", async () => {
    const field = uuidv7();
    await admin.query("INSERT INTO teams (id, tenant_id, name) VALUES ($1, $2, 'Field')", [field, demoId]);
    const res = await callJson<Member>("PATCH", `${base}/${MANAGER}`, {
      cookie: owner,
      body: { teamIds: [TEAM, field] },
    });
    expect(res.status).toBe(200);
    expect(res.body.teams.map((t) => [t.id, t.isManager])).toEqual([
      [field, false],
      [TEAM, true],
    ]);

    const dropped = await callJson<Member>("PATCH", `${base}/${MANAGER}`, {
      cookie: owner,
      body: { teamIds: [field] },
    });
    expect(dropped.body.teams.map((t) => t.id)).toEqual([field]);
    const { rows } = await admin.query("SELECT metadata FROM audit_logs WHERE action = 'member.teams_changed'");
    expect(rows).toHaveLength(2);

    const foreign = uuidv7();
    await admin.query("INSERT INTO teams (id, tenant_id, name) VALUES ($1, $2, 'Theirs')", [foreign, secondId]);
    const bad = await callJson<ApiError>("PATCH", `${base}/${MANAGER}`, {
      cookie: owner,
      body: { teamIds: [foreign] },
    });
    expect(bad.status).toBe(422);
    expect(bad.body.error.fields?.[0]?.path).toBe("teamIds");
  });
});

describe("deactivate / reactivate", () => {
  const deactivate = (id: string, cookie = owner) =>
    callJson<ApiError & Member>("POST", `${base}/${id}/deactivate`, { cookie, body: { handoverUserId: null } });

  test("refused for yourself, the last owner, and a member with an open lead", async () => {
    expect((await deactivate(OWNER)).status).toBe(403);
    const last = await deactivateMember(ownerCtx(3), OWNER, META).catch((e) => e);
    expect(asError(last).status).toBe(409);
    expect(asError(last).message).toBe(LAST_OWNER_MESSAGE);

    const source = await admin.query<{ id: string }>("SELECT id FROM lead_sources WHERE tenant_id = $1 LIMIT 1", [
      demoId,
    ]);
    await admin.query(
      `INSERT INTO leads (id, tenant_id, lead_number, customer_name, phone_raw, source_id, assigned_user_id, updated_at)
       VALUES ($1, $2, 999, 'Test Lead', '9876543210', $3, $4, now())`,
      [uuidv7(), demoId, source.rows[0]?.id, SALES1],
    );
    const open = await deactivate(SALES1);
    expect(open.status).toBe(409);
    expect(open.body.error.message).toBe("Hand over their leads first.");
    const { rows } = await admin.query("SELECT status FROM tenant_users WHERE id = $1", [SALES1]);
    expect(rows[0]?.status).toBe("active");
  });

  test("success: out of teams, fixed-user source cleared, 404 here, other business still works; reactivate", async () => {
    await admin.query("UPDATE leads SET assigned_user_id = NULL WHERE assigned_user_id = $1", [SALES1]);
    await admin.query(
      "UPDATE lead_sources SET auto_assign_mode = 'fixed_user', auto_assign_user_id = $1 WHERE tenant_id = $2",
      [SALES1, demoId],
    );
    // SALES1 also belongs to Second Business.
    await admin.query(
      `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status, joined_at)
       VALUES ($1, $2, (SELECT user_id FROM tenant_users WHERE id = $3), $4, 'active', now())`,
      [uuidv7(), secondId, SALES1, await systemRoleId(admin, "salesperson")],
    );
    const sales = await signedIn(DEMO_SALES);

    const res = await deactivate(SALES1);
    expect(res.status).toBe(200);
    expect(res.body.status).toBe("deactivated");
    expect(res.body.teams).toEqual([]);
    expect((await admin.query("SELECT 1 FROM team_members WHERE tenant_user_id = $1", [SALES1])).rowCount).toBe(0);
    const { rows } = await admin.query(
      `SELECT count(*) FILTER (WHERE auto_assign_mode = 'none' AND auto_assign_user_id IS NULL)::int AS cleared,
              count(*)::int AS total FROM lead_sources WHERE tenant_id = $1`,
      [demoId],
    );
    expect(rows[0]?.cleared).toBe(rows[0]?.total);
    const audits = await admin.query("SELECT metadata FROM audit_logs WHERE action = 'member.deactivated'");
    expect(audits.rows[0]?.metadata).toMatchObject({ teamsLeft: 1, leadSourcesCleared: rows[0]?.total });

    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie: sales })).status).toBe(404);
    expect((await callJson("GET", `/api/v1/t/${secondId}`, { cookie: sales })).status).toBe(200);
    expect((await deactivate(SALES1)).status).toBe(409);

    const back = await callJson<Member>("POST", `${base}/${SALES1}/reactivate`, { cookie: owner });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ status: "active", role: "salesperson", teams: [] });
    expect((await admin.query("SELECT 1 FROM audit_logs WHERE action = 'member.reactivated'")).rowCount).toBe(1);
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie: sales })).status).toBe(200);
    expect((await callJson("POST", `${base}/${SALES1}/reactivate`, { cookie: owner })).status).toBe(409);
  });

  test("another business's membership id → 404", async () => {
    const second = await signedIn(SECOND_OWNER);
    await markSteppedUp(admin, second);
    const res = await callJson("POST", `/api/v1/t/${secondId}/members/${SALES1}/deactivate`, {
      cookie: second,
      body: { handoverUserId: null },
    });
    expect(res.status).toBe(404);
  });
});
