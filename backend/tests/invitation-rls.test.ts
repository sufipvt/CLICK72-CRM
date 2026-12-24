import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import { db } from "../src/lib/db";
import { hashSessionToken } from "../src/lib/hash";
import { uuidv7 } from "../src/lib/time";
import { freshSeed } from "./helpers/auth";
import { connectAdminClient, resetTestTables, systemRoleId } from "./helpers/test-db";

// The invitations_token_select policy (migration 20261224090000, D-028), checked as c72_app through the
// real db helpers: it opens exactly one row, only with no tenant set and only for the matching hash.

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
const TOKEN = "a-known-demo-invite-token";
const hex = Buffer.from(hashSessionToken(TOKEN)).toString("hex");
let admin: Client;
let inviteId: string;

beforeAll(async () => {
  admin = await connectAdminClient();
  await freshSeed(admin);
  inviteId = uuidv7();
  await admin.query(
    `INSERT INTO invitations (id, tenant_id, email, role_id, token_hash, invited_by, expires_at)
     VALUES ($1, $2, 'rls@example.com', $3, $4, $5, now() + interval '7 days')`,
    [
      inviteId,
      demoId,
      await systemRoleId(admin, "salesperson"),
      Buffer.from(hashSessionToken(TOKEN)),
      seedId("8001", "user", 1),
    ],
  );
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("invitations_token_select", () => {
  test("no tenant, no hash set (or an empty one) → zero invitations", async () => {
    expect(await db.asIdentity((tx) => tx.invitation.findMany())).toEqual([]);
    const empty = await db.asIdentity(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invite_token_hash', '', true)`;
      return tx.invitation.findMany();
    });
    expect(empty).toEqual([]);
  });

  test("no tenant, the right hash → exactly that one row", async () => {
    const rows = await db.asIdentity(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${hex}, true)`;
      return tx.invitation.findMany({ select: { id: true, tenantId: true } });
    });
    expect(rows).toEqual([{ id: inviteId, tenantId: demoId }]);
  });

  test("inside Second Business with a Demo token's hash set → no Demo invitation", async () => {
    const rows = await db.withTenant({ tenantId: secondId }, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${hex}, true)`;
      return tx.invitation.findMany({ where: { tenantId: demoId } });
    });
    expect(rows).toEqual([]);
    const all = await db.withTenant({ tenantId: secondId }, async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${hex}, true)`;
      return tx.invitation.findMany();
    });
    expect(all.every((r) => r.tenantId === secondId)).toBe(true);
  });

  test("the policy only reads: with the hash set and no tenant, the row can't be changed", async () => {
    const count = await db.asIdentity(async (tx) => {
      await tx.$executeRaw`SELECT set_config('app.invite_token_hash', ${hex}, true)`;
      return (await tx.invitation.updateMany({ data: { revokedAt: new Date() } })).count;
    });
    expect(count).toBe(0);
  });
});
