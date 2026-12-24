import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import { type ApiError, callJson, DEMO_OWNER, DEMO_SALES, freshSeed, signedIn } from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Teams (step 1.4, D-028). PUT members runs through the real route (c72_app), proving the DELETE grant.

const [demoId] = SEED_TENANT_IDS as [string, string];
const TEAM = seedId("8001", "team");
const m = (n: number) => seedId("8001", "member", n);
const base = `/api/v1/t/${demoId}/teams`;

interface Team {
  id: string;
  name: string;
  memberCount: number;
}

let admin: Client;
let owner: string;

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("teams", () => {
  test("list for any member; create, rename, duplicate name → 409", async () => {
    const sales = await signedIn(DEMO_SALES);
    const list = await callJson<{ items: Team[] }>("GET", base, { cookie: sales });
    expect(list.body.items).toEqual([{ id: TEAM, name: "Sales Team", memberCount: 3 }]);

    const created = await callJson<Team>("POST", base, {
      cookie: owner,
      body: { name: "Field" },
      headers: { "Idempotency-Key": "team-create-1" },
    });
    expect(created.status).toBe(201);
    const replay = await callJson<Team>("POST", base, {
      cookie: owner,
      body: { name: "Field" },
      headers: { "Idempotency-Key": "team-create-1" },
    });
    expect(replay.status).toBe(200);
    expect(replay.body.id).toBe(created.body.id);

    expect((await callJson("POST", base, { cookie: owner, body: { name: "sales team" } })).status).toBe(409);
    const renamed = await callJson<Team>("PATCH", `${base}/${created.body.id}`, {
      cookie: owner,
      body: { name: "Field Ops" },
    });
    expect(renamed.body.name).toBe("Field Ops");
    expect(
      (await callJson("PATCH", `${base}/${created.body.id}`, { cookie: owner, body: { name: "SALES TEAM" } })).status,
    ).toBe(409);
    const { rows } = await admin.query("SELECT action FROM audit_logs WHERE entity_type = 'team' ORDER BY id");
    expect(rows.map((r) => r.action)).toEqual(["team.created", "team.renamed"]);
  });

  test("PUT members replaces the list in one go", async () => {
    const res = await callJson<Team>("PUT", `${base}/${TEAM}/members`, {
      cookie: owner,
      body: { members: [{ membershipId: m(3), isManager: true }] },
    });
    expect(res.status).toBe(200);
    expect(res.body.memberCount).toBe(1);
    const { rows } = await admin.query("SELECT tenant_user_id, is_manager FROM team_members WHERE team_id = $1", [
      TEAM,
    ]);
    expect(rows).toEqual([{ tenant_user_id: m(3), is_manager: true }]);
    expect((await admin.query("SELECT 1 FROM audit_logs WHERE action = 'team.members_replaced'")).rowCount).toBe(1);
  });

  test("only active members of this business: another business's or a deactivated member → 422, nothing changes", async () => {
    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE id = $1", [m(4)]);
    const res = await callJson<ApiError>("PUT", `${base}/${TEAM}/members`, {
      cookie: owner,
      body: {
        members: [
          { membershipId: m(3), isManager: false },
          { membershipId: seedId("8002", "member", 2), isManager: false },
          { membershipId: m(4), isManager: false },
        ],
      },
    });
    expect(res.status).toBe(422);
    expect(res.body.error.fields?.map((f) => f.path)).toEqual(["members.1.membershipId", "members.2.membershipId"]);
    const dup = await callJson<ApiError>("PUT", `${base}/${TEAM}/members`, {
      cookie: owner,
      body: {
        members: [
          { membershipId: m(3), isManager: false },
          { membershipId: m(3), isManager: true },
        ],
      },
    });
    expect(dup.status).toBe(422);
    expect((await admin.query("SELECT 1 FROM team_members WHERE team_id = $1", [TEAM])).rowCount).toBe(3);
  });

  test("salesperson can't manage teams", async () => {
    const sales = await signedIn(DEMO_SALES);
    expect((await callJson("POST", base, { cookie: sales, body: { name: "Mine" } })).status).toBe(403);
  });
});
