import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS, seedId } from "../scripts/seed";
import * as password from "../src/lib/password";
import { uuidv7 } from "../src/lib/time";
import {
  type ApiError,
  call,
  callJson,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  SECOND_OWNER,
  sessionTokenFrom,
  signedIn,
} from "./helpers/auth";
import { clearAuthEmailJobs, queuedToken } from "./helpers/auth-email";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Accepting an invitation (step 1.4, D-028): new account vs existing account, and the race between them.

const [demoId] = SEED_TENANT_IDS as [string, string];
const TEAM = seedId("8001", "team");
const PASSWORD = "a long passphrase 123";
const ACCEPT = "/api/v1/auth/invitations/accept";

let admin: Client;
let owner: string;

/** Invites `email` to Demo Business as a salesperson in the Sales Team; returns the raw link token. */
async function inviteToken(email: string): Promise<string> {
  await clearAuthEmailJobs();
  const res = await callJson("POST", `/api/v1/t/${demoId}/invitations`, {
    cookie: owner,
    body: { email, roleKey: "salesperson", teamId: TEAM },
  });
  expect(res.status).toBe(201);
  return (await queuedToken("invite")).token;
}

async function membership(email: string) {
  const { rows } = await admin.query(
    `SELECT tu.id, tu.status, r.key AS role FROM tenant_users tu JOIN users u ON u.id = tu.user_id
     JOIN roles r ON r.id = tu.role_id WHERE tu.tenant_id = $1 AND u.email = $2`,
    [demoId, email],
  );
  return rows[0] ?? null;
}

async function inviteOpen(email: string): Promise<boolean> {
  const { rows } = await admin.query(
    "SELECT 1 FROM invitations WHERE tenant_id = $1 AND email = $2 AND accepted_at IS NULL AND revoked_at IS NULL",
    [demoId, email],
  );
  return rows.length === 1;
}

async function insertUser(email: string): Promise<void> {
  await admin.query(
    "INSERT INTO users (id, email, name, password_hash, updated_at) VALUES ($1, $2, 'Racer', 'x', now())",
    [uuidv7(), email],
  );
}

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
});

afterEach(async () => {
  await clearAuthEmailJobs();
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("no account yet", () => {
  test("creates a verified user, the membership and a session; the same link twice fails", async () => {
    const email = "new.person@example.com";
    const token = await inviteToken(email);
    const look = await callJson<{ accountExists: boolean; businessName: string; roleName: string; email: string }>(
      "POST",
      "/api/v1/auth/invitations/lookup",
      { body: { token } },
    );
    expect(look.body).toEqual({ businessName: "Demo Business", roleName: "Salesperson", email, accountExists: false });

    const missing = await callJson<ApiError>("POST", ACCEPT, { body: { token } });
    expect(missing.status).toBe(422);
    expect(missing.body.error.fields?.map((f) => f.path)).toEqual(["name", "password"]);
    const weak = await callJson<ApiError>("POST", ACCEPT, { body: { token, name: "New Person", password: "short" } });
    expect(weak.status).toBe(422);
    expect(weak.body.error.fields?.[0]?.path).toBe("password");

    const res = await call("POST", ACCEPT, { body: { token, name: "New Person", password: PASSWORD } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ tenantId: demoId, newAccount: true });
    const cookie = sessionTokenFrom(res) as string;
    expect(cookie).toBeTruthy();

    const { rows } = await admin.query("SELECT email_verified_at FROM users WHERE email = $1", [email]);
    expect(rows[0]?.email_verified_at).not.toBeNull();
    expect(await membership(email)).toMatchObject({ status: "active", role: "salesperson" });
    const team = await admin.query(
      "SELECT 1 FROM team_members tm JOIN tenant_users tu ON tu.id = tm.tenant_user_id JOIN users u ON u.id = tu.user_id WHERE u.email = $1 AND tm.team_id = $2",
      [email, TEAM],
    );
    expect(team.rowCount).toBe(1);
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie })).status).toBe(200);
    // Signs in with the new password too.
    expect((await call("POST", "/api/v1/auth/login", { body: { email, password: PASSWORD } })).status).toBe(200);

    const again = await callJson<ApiError>("POST", ACCEPT, { body: { token, name: "New Person", password: PASSWORD } });
    expect(again.status).toBe(422);
    const audits = await admin.query(
      "SELECT action FROM audit_logs WHERE action IN ('invitation.accepted', 'member.joined')",
    );
    expect(audits.rowCount).toBe(2);
  });
});

describe("account already exists", () => {
  test("signed in as someone else (or not at all) → 401 naming the masked email; nothing changes", async () => {
    const token = await inviteToken(SECOND_OWNER);
    const sales = await signedIn(DEMO_SALES);
    for (const cookie of [sales, undefined]) {
      const res = await callJson<ApiError>("POST", ACCEPT, { cookie, body: { token, name: "X", password: PASSWORD } });
      expect(res.status).toBe(401);
      expect(res.body.error.message).toBe("Sign in as o•••@second.click72.test to accept.");
    }
    expect(await membership(SECOND_OWNER)).toBeNull();
    expect(await inviteOpen(SECOND_OWNER)).toBe(true);
    // The salesperson's own memberships are untouched.
    const { rows } = await admin.query(
      "SELECT count(*)::int AS n FROM tenant_users tu JOIN users u ON u.id = tu.user_id WHERE u.email = $1",
      [DEMO_SALES],
    );
    expect(rows[0]?.n).toBe(1);
  });

  test("signed in as that user → joined", async () => {
    const token = await inviteToken(SECOND_OWNER);
    const second = await signedIn(SECOND_OWNER);
    const res = await callJson("POST", ACCEPT, { cookie: second, body: { token } });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ tenantId: demoId, newAccount: false });
    expect(await membership(SECOND_OWNER)).toMatchObject({ status: "active", role: "salesperson" });
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie: second })).status).toBe(200);
    expect((await callJson("POST", ACCEPT, { cookie: second, body: { token } })).status).toBe(422);
  });
});

describe("race: the account appears between lookup and accept", () => {
  test("created before accept runs → the existing-account path (401)", async () => {
    const email = "race@example.com";
    const token = await inviteToken(email);
    const look = await callJson<{ accountExists: boolean }>("POST", "/api/v1/auth/invitations/lookup", {
      body: { token },
    });
    expect(look.body.accountExists).toBe(false);
    await insertUser(email);

    const res = await callJson<ApiError>("POST", ACCEPT, { body: { token, name: "New Person", password: PASSWORD } });
    expect(res.status).toBe(401);
    expect(res.body.error.message).toBe("Sign in as r•••@example.com to accept.");
    expect(await membership(email)).toBeNull();
    expect(await inviteOpen(email)).toBe(true);
  });

  test("created while accept runs (unique violation on users.email) → 401, not a 500", async () => {
    const email = "race2@example.com";
    const token = await inviteToken(email);
    const real = password.hashPassword;
    // hashPassword runs after accept's own "does an account exist?" check and before it creates the user.
    const spy = spyOn(password, "hashPassword").mockImplementation(async (plain: string) => {
      await insertUser(email);
      return real(plain);
    });
    try {
      const res = await callJson<ApiError>("POST", ACCEPT, { body: { token, name: "New Person", password: PASSWORD } });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(res.status).toBe(401);
      expect(res.body.error.message).toBe("Sign in as r•••@example.com to accept.");
    } finally {
      spy.mockRestore();
    }
    expect(await membership(email)).toBeNull();
    expect(await inviteOpen(email)).toBe(true);
    const { rows } = await admin.query("SELECT name FROM users WHERE email = $1", [email]);
    expect(rows).toEqual([{ name: "Racer" }]);
  });
});
