import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import type { LeadSource } from "../src/modules/lead-sources/lead-sources.schemas";
import {
  type ApiError,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  signedIn,
  userId,
} from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
const base = `/api/v1/t/${demoId}/lead-sources`;
let admin: Client;
let owner: string;

type Res = LeadSource & ApiError;
const list = async (cookie = owner) =>
  (await callJson<{ items: LeadSource[]; nextCursor: null }>("GET", base, { cookie })).body;
const create = (body: unknown, key?: string) =>
  callJson<Res>("POST", base, { cookie: owner, body, headers: key ? { "Idempotency-Key": key } : {} });
const update = (id: string, body: unknown) => callJson<Res>("PATCH", `${base}/${id}`, { cookie: owner, body });
const website = async () => (await list()).items.find((s) => s.name === "Website") as LeadSource;

async function oneId(sql: string, params: unknown[]): Promise<string> {
  const { rows } = await admin.query<{ id: string }>(sql, params);
  return (rows[0] as { id: string }).id;
}
const demoTeam = () => oneId("SELECT id FROM teams WHERE tenant_id = $1", [demoId]);
const membership = async (tenantId: string, email: string) =>
  oneId("SELECT id FROM tenant_users WHERE tenant_id = $1 AND user_id = $2", [tenantId, await userId(admin, email)]);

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

describe("lead sources", () => {
  test("any member lists them by name, as { items, nextCursor }", async () => {
    const body = await list(await signedIn(DEMO_SALES));
    expect(body.nextCursor).toBeNull();
    expect(body.items.map((s) => [s.name, s.type, s.status, s.autoAssignMode])).toEqual([
      ["Manual", "manual", "active", "none"],
      ["Website", "website", "active", "none"],
    ]);
  });

  test("create: 201, audited; replay with the same key gives 200 and one row", async () => {
    const first = await create({ name: "Trade fair", type: "other" }, "create-trade-fair");
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ name: "Trade fair", type: "other", status: "active", autoAssignMode: "none" });
    const again = await create({ name: "Trade fair", type: "other" }, "create-trade-fair");
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect((await list()).items).toHaveLength(3);
    const { rows } = await admin.query("SELECT action FROM audit_logs WHERE tenant_id = $1", [demoId]);
    expect(rows.map((r) => r.action)).toEqual(["lead_source.created"]);
  });

  test("a duplicate name, in any case, gives 409 CONFLICT", async () => {
    const res = await create({ name: "WEBSITE", type: "website" });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("A lead source with this name already exists.");
    const manual = (await list()).items.find((s) => s.name === "Manual") as LeadSource;
    expect((await update(manual.id, { name: "website" })).status).toBe(409);
  });

  test("round_robin needs a team of this business and clears the user", async () => {
    const src = await website();
    const team = await demoTeam();
    const res = await update(src.id, { autoAssignMode: "round_robin", autoAssignTeamId: team, autoAssignUserId: null });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ autoAssignMode: "round_robin", autoAssignTeamId: team, autoAssignUserId: null });

    const missing = await update(src.id, { autoAssignMode: "round_robin", autoAssignTeamId: null });
    expect(missing.status).toBe(422);
    expect(missing.body.error.fields?.[0]?.path).toBe("autoAssignTeamId");
  });

  test("fixed_user needs an active member of this business and clears the team", async () => {
    const src = await website();
    const sales = await membership(demoId, DEMO_SALES);
    await update(src.id, { autoAssignMode: "round_robin", autoAssignTeamId: await demoTeam() });
    const res = await update(src.id, { autoAssignMode: "fixed_user", autoAssignUserId: sales });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ autoAssignMode: "fixed_user", autoAssignUserId: sales, autoAssignTeamId: null });

    await admin.query("UPDATE tenant_users SET status = 'deactivated' WHERE id = $1", [
      await membership(demoId, DEMO_MANAGER),
    ]);
    const inactive = await update(src.id, { autoAssignUserId: await membership(demoId, DEMO_MANAGER) });
    expect(inactive.status).toBe(422);
    expect(inactive.body.error.fields?.[0]?.path).toBe("autoAssignUserId");
  });

  test("a team or member of another business is rejected like a missing one", async () => {
    const src = await website();
    const secondTeam = Bun.randomUUIDv7();
    await admin.query("INSERT INTO teams (id, tenant_id, name) VALUES ($1, $2, 'Second Team')", [secondTeam, secondId]);
    const secondMember = await oneId("SELECT id FROM tenant_users WHERE tenant_id = $1 LIMIT 1", [secondId]);

    expect((await update(src.id, { autoAssignMode: "round_robin", autoAssignTeamId: secondTeam })).status).toBe(422);
    expect((await update(src.id, { autoAssignMode: "fixed_user", autoAssignUserId: secondMember })).status).toBe(422);
    expect(
      (await create({ name: "X", type: "other", autoAssignMode: "fixed_user", autoAssignUserId: secondMember })).status,
    ).toBe(422);
  });

  test("the database refuses a cross-business target even without the service check", async () => {
    const src = await website();
    const secondMember = await oneId("SELECT id FROM tenant_users WHERE tenant_id = $1 LIMIT 1", [secondId]);
    await expect(
      admin.query("UPDATE lead_sources SET auto_assign_user_id = $1 WHERE id = $2", [secondMember, src.id]),
    ).rejects.toThrow(/foreign key/);
  });

  test("none clears both targets; updates are audited with field names", async () => {
    const src = await website();
    await update(src.id, { autoAssignMode: "round_robin", autoAssignTeamId: await demoTeam() });
    const res = await update(src.id, { autoAssignMode: "none", status: "inactive" });
    expect(res.body).toMatchObject({
      autoAssignMode: "none",
      autoAssignTeamId: null,
      autoAssignUserId: null,
      status: "inactive",
    });
    const { rows } = await admin.query(
      "SELECT metadata FROM audit_logs WHERE tenant_id = $1 AND action = 'lead_source.updated' ORDER BY created_at",
      [demoId],
    );
    expect(rows.map((r) => r.metadata.changed)).toEqual([
      ["autoAssignMode", "autoAssignTeamId"],
      ["autoAssignMode", "status"],
    ]);
  });

  test("unknown id → 404; bad type or unknown keys → 422; salesperson → 403", async () => {
    expect((await update(crypto.randomUUID(), { name: "x" })).status).toBe(404);
    expect((await create({ name: "x", type: "carrier_pigeon" })).status).toBe(422);
    expect((await create({ name: "x", type: "other", tenantId: secondId })).status).toBe(422);
    const sales = await signedIn(DEMO_SALES);
    expect((await callJson("POST", base, { cookie: sales, body: { name: "x", type: "other" } })).status).toBe(403);
  });
});
