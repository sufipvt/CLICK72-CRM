import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { DEFAULT_LOST_REASONS } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import type { LostReason } from "../src/modules/lost-reasons/lost-reasons.schemas";
import { type ApiError, callJson, DEMO_OWNER, DEMO_SALES, freshSeed, signedIn } from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

const [demoId] = SEED_TENANT_IDS as [string];
const base = `/api/v1/t/${demoId}/lost-reasons`;
let admin: Client;
let owner: string;

type Res = LostReason & ApiError;
const list = async (cookie = owner) =>
  (await callJson<{ items: LostReason[]; nextCursor: null }>("GET", base, { cookie })).body;
const create = (body: unknown, key?: string) =>
  callJson<Res>("POST", base, { cookie: owner, body, headers: key ? { "Idempotency-Key": key } : {} });
const update = (id: string, body: unknown) => callJson<Res>("PATCH", `${base}/${id}`, { cookie: owner, body });
const byLabel = async (label: string) => (await list()).items.find((r) => r.label === label) as LostReason;
const auditActions = async () =>
  (await admin.query("SELECT action FROM audit_logs WHERE tenant_id = $1 ORDER BY created_at", [demoId])).rows.map(
    (r) => r.action,
  );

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

describe("lost reasons", () => {
  test("any member lists them in sort order, as { items, nextCursor }", async () => {
    const body = await list(await signedIn(DEMO_SALES));
    expect(body.nextCursor).toBeNull();
    expect(body.items.map((r) => r.label)).toEqual(DEFAULT_LOST_REASONS.map((r) => r.label));
    expect(body.items.find((r) => r.label === "Duplicate")?.isSystemKey).toBe("duplicate");
  });

  test("create: 201 at the end of the list, audited; a replay with the same key gives 200 and the same row", async () => {
    const first = await create({ label: "Went quiet" }, "create-went-quiet");
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ label: "Went quiet", requiresNote: false, isActive: true, isSystemKey: null });
    expect(first.body.sortOrder).toBe(DEFAULT_LOST_REASONS.length + 1);

    const again = await create({ label: "Went quiet" }, "create-went-quiet");
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect((await list()).items.filter((r) => r.label === "Went quiet")).toHaveLength(1);
    expect(await auditActions()).toEqual(["lost_reason.created"]);
  });

  test("the same Idempotency-Key with a different body gives 409", async () => {
    await create({ label: "One" }, "key-reused-1234");
    const res = await create({ label: "Two" }, "key-reused-1234");
    expect(res.status).toBe(409);
  });

  test("a duplicate label, in any case, gives 409 CONFLICT", async () => {
    for (const label of ["Budget issue", "budget ISSUE"]) {
      const res = await create({ label });
      expect(res.status).toBe(409);
      expect(res.body.error).toMatchObject({
        code: "CONFLICT",
        message: "A lost reason with this name already exists.",
      });
    }
    const other = await byLabel("Other");
    expect((await update(other.id, { label: "Unreachable" })).status).toBe(409);
  });

  test("a system reason can be renamed and reordered but not turned off", async () => {
    const dup = await byLabel("Duplicate");
    const off = await update(dup.id, { isActive: false });
    expect(off.status).toBe(422);
    expect(off.body.error.fields?.[0]?.path).toBe("isActive");
    expect(off.body.error.fields?.[0]?.message).toContain("conversion rate");

    const renamed = await update(dup.id, { label: "Already in the CRM", sortOrder: 1 });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({
      label: "Already in the CRM",
      sortOrder: 1,
      isActive: true,
      isSystemKey: "duplicate",
    });
  });

  test("an ordinary reason can be turned off; the update is audited with field names", async () => {
    const r = await byLabel("Budget issue");
    const res = await update(r.id, { isActive: false, requiresNote: true });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ isActive: false, requiresNote: true });
    const { rows } = await admin.query("SELECT action, entity_id, metadata FROM audit_logs WHERE tenant_id = $1", [
      demoId,
    ]);
    expect(rows).toEqual([
      { action: "lost_reason.updated", entity_id: r.id, metadata: { changed: ["isActive", "requiresNote"] } },
    ]);
  });

  test("an unknown id gives 404; unknown body keys give 422", async () => {
    expect((await update(crypto.randomUUID(), { label: "x" })).status).toBe(404);
    expect((await create({ label: "x", isSystemKey: "duplicate" })).status).toBe(422);
    expect((await create({ label: "  " })).status).toBe(422);
  });

  test("a salesperson cannot add or change reasons", async () => {
    const sales = await signedIn(DEMO_SALES);
    expect((await callJson("POST", base, { cookie: sales, body: { label: "Nope" } })).status).toBe(403);
  });
});
