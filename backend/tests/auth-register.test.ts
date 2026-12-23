import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import { RESPONSE_FLOOR_MS } from "../src/modules/auth/account.service";
import { type ApiError, call, callJson, DEMO_OWNER, freshSeed, login, SECOND_OWNER, signedIn } from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails, queuedToken } from "./helpers/auth-email";
import { captureLogs } from "./helpers/capture-logs";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

let admin: Client;

const PASSWORD = "a quiet harbour at dawn";
const newOwner = (email = "asha@raointeriors.test") => ({
  name: "Asha Rao",
  email,
  password: PASSWORD,
  businessName: "Rao Interiors",
  timezone: "Asia/Calcutta",
  country: "in",
});
const ip = (n: number) => `198.51.100.${n}`;

async function count(sql: string, params: unknown[] = []): Promise<number> {
  const { rows } = await admin.query<{ n: string }>(sql, params);
  return Number(rows[0]?.n ?? 0);
}

const tableCounts = async () => ({
  users: await count("SELECT count(*) AS n FROM users"),
  tenants: await count("SELECT count(*) AS n FROM tenants"),
  memberships: await count("SELECT count(*) AS n FROM tenant_users"),
  verifications: await count("SELECT count(*) AS n FROM email_verifications"),
});

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  await clearAuthEmailJobs();
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("POST /api/v1/auth/register", () => {
  test("a new email creates the user, the business with every default, the owner membership and a 24 h token", async () => {
    const res = await callJson("POST", "/api/v1/auth/register", { body: newOwner() });
    expect(res.status).toBe(202);
    expect(res.body).toEqual({ message: "Check your inbox to continue." });

    const { rows: users } = await admin.query("SELECT id, name, email_verified_at FROM users WHERE email = $1", [
      "asha@raointeriors.test",
    ]);
    expect(users).toHaveLength(1);
    expect(users[0].email_verified_at).toBeNull();
    const userId = users[0].id;

    const { rows: members } = await admin.query(
      `SELECT tu.tenant_id, tu.status, r.key, t.name, t.status AS tenant_status, t.timezone, t.default_country, t.settings
         FROM tenant_users tu JOIN roles r ON r.id = tu.role_id JOIN tenants t ON t.id = tu.tenant_id
        WHERE tu.user_id = $1`,
      [userId],
    );
    expect(members).toHaveLength(1);
    const m = members[0];
    expect(m).toMatchObject({
      key: "owner",
      status: "active",
      name: "Rao Interiors",
      tenant_status: "trial",
      timezone: "Asia/Kolkata", // the browser's old alias, stored under today's name
      default_country: "IN",
      settings: {},
    });
    const tenantId = m.tenant_id;
    expect(await count("SELECT count(*) AS n FROM lead_sources WHERE tenant_id = $1", [tenantId])).toBe(2);
    expect(await count("SELECT count(*) AS n FROM lost_reasons WHERE tenant_id = $1", [tenantId])).toBe(8);
    expect(
      await count(
        "SELECT count(*) AS n FROM tenant_counters WHERE tenant_id = $1 AND key = 'lead_number' AND value = 0",
        [tenantId],
      ),
    ).toBe(1);

    const { rows: tokens } = await admin.query("SELECT id, expires_at FROM email_verifications WHERE user_id = $1", [
      userId,
    ]);
    expect(tokens).toHaveLength(1);
    const ttlHours = (new Date(tokens[0].expires_at).getTime() - Date.now()) / 3_600_000;
    expect(ttlHours).toBeGreaterThan(23.9);
    expect(ttlHours).toBeLessThanOrEqual(24);

    const { rows: audits } = await admin.query("SELECT action, tenant_id FROM audit_logs ORDER BY action");
    expect(audits).toEqual([
      { action: "auth.register", tenant_id: tenantId },
      { action: "tenant.created", tenant_id: tenantId },
    ]);

    // The verify email is queued with the token row's id; the raw token is only inside the (encrypted) job.
    const queued = await queuedToken("verify");
    expect(queued.tokenId).toBe(tokens[0].id);
    expect(queued.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await queuedAuthEmails())[0]?.id).toBe(`auth-${tokens[0].id}`);

    // No session yet; the new owner signs in (unverified is allowed) and sees their business with its defaults.
    expect(res.text).not.toContain(queued.token);
    const signIn = await login("asha@raointeriors.test", PASSWORD);
    expect(signIn.res.status).toBe(200);
    const cookie = signIn.token as string;
    const me = await callJson<{ user: { emailVerified: boolean }; memberships: { tenantId: string }[] }>(
      "GET",
      "/api/v1/me",
      {
        cookie,
      },
    );
    expect(me.body.user.emailVerified).toBe(false);
    expect(me.body.memberships.map((x) => x.tenantId)).toEqual([tenantId]);
    expect((await call("GET", `/api/v1/t/${tenantId}`, { cookie })).status).toBe(200);
    const sources = await callJson<{ items: { name: string }[] }>("GET", `/api/v1/t/${tenantId}/lead-sources`, {
      cookie,
    });
    expect(sources.body.items.map((s) => s.name).sort()).toEqual(["Manual", "Website"]);
    const reasons = await callJson<{ items: unknown[] }>("GET", `/api/v1/t/${tenantId}/lost-reasons`, { cookie });
    expect(reasons.body.items).toHaveLength(8);
  });

  test("a registered business is kept apart: outsiders get 404 on it, and its owner gets 404 on others", async () => {
    expect((await call("POST", "/api/v1/auth/register", { body: newOwner() })).status).toBe(202);
    const { rows } = await admin.query("SELECT id FROM tenants WHERE name = 'Rao Interiors'");
    const newTenantId: string = rows[0].id;
    const demoId = SEED_TENANT_IDS[0] as string;

    const outsider = await callJson<ApiError>("GET", `/api/v1/t/${newTenantId}`, {
      cookie: await signedIn(SECOND_OWNER),
    });
    expect(outsider.status).toBe(404);
    expect(outsider.body.error.code).toBe("NOT_FOUND");
    for (const leak of [newTenantId, "Rao Interiors", "Asia/Kolkata"]) expect(outsider.text).not.toContain(leak);

    const signIn = await login("asha@raointeriors.test", PASSWORD);
    const newOwnerView = await callJson<ApiError>("GET", `/api/v1/t/${demoId}`, { cookie: signIn.token as string });
    expect(newOwnerView.status).toBe(404);
    for (const leak of [demoId, "Demo Business"]) expect(newOwnerView.text).not.toContain(leak);
  });

  test("an email that already has an account: same status and body, nothing created, its owner is emailed", async () => {
    const fresh = await callJson("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(1) });
    await clearAuthEmailJobs();
    const before = await tableCounts();

    const known = await callJson("POST", "/api/v1/auth/register", {
      body: { ...newOwner(DEMO_OWNER.toUpperCase()), businessName: "Another Business" },
      ip: ip(2),
    });
    expect(known.status).toBe(fresh.status);
    expect(known.text).toBe(fresh.text);
    expect(await tableCounts()).toEqual(before);

    const jobs = await queuedAuthEmails();
    expect(jobs.map((j) => j.data.kind)).toEqual(["signup_exists"]);
    expect(jobs[0]?.data).toMatchObject({ userId: expect.any(String) });
    expect(JSON.stringify(jobs[0]?.data)).not.toContain(DEMO_OWNER);
    expect(await count("SELECT count(*) AS n FROM audit_logs WHERE action = 'auth.register_existing'")).toBe(1);
  });

  test("a failure part-way through the transaction leaves nothing behind", async () => {
    const before = await tableCounts();
    // The user row is written first; then the business creator can't find the owner role and throws.
    await admin.query("UPDATE roles SET key = 'owner_hidden' WHERE tenant_id IS NULL AND key = 'owner'");
    try {
      const res = await call("POST", "/api/v1/auth/register", { body: newOwner() });
      expect(res.status).toBe(500);
    } finally {
      await admin.query("UPDATE roles SET key = 'owner' WHERE tenant_id IS NULL AND key = 'owner_hidden'");
    }
    expect(await tableCounts()).toEqual(before);
    expect(await count("SELECT count(*) AS n FROM audit_logs")).toBe(0);
    expect(await queuedAuthEmails()).toEqual([]);
  });

  test("two sign-ups with the same new email at once create one account", async () => {
    const [a, b] = await Promise.all([
      callJson("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(3) }),
      callJson("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(4) }),
    ]);
    expect([a.status, b.status]).toEqual([202, 202]);
    expect(a.text).toBe(b.text);
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'asha@raointeriors.test'")).toBe(1);
    expect(await count("SELECT count(*) AS n FROM tenants")).toBe(3);
    expect((await queuedAuthEmails()).map((j) => j.data.kind).sort()).toEqual(["signup_exists", "verify"]);
  });

  test("password rules give field messages: a common password, and one containing the email's first part", async () => {
    const common = await callJson<ApiError>("POST", "/api/v1/auth/register", {
      body: { ...newOwner(), password: "QwertyUiop" },
    });
    expect(common.status).toBe(422);
    expect(common.body.error.fields).toEqual([
      { path: "password", message: "This password is too common and easy to guess. Choose another one." },
    ]);

    const local = await callJson<ApiError>("POST", "/api/v1/auth/register", {
      body: { ...newOwner(), password: "asha-likes-long-walks" },
    });
    expect(local.status).toBe(422);
    expect(local.body.error.fields?.[0]?.path).toBe("password");
    expect(await count("SELECT count(*) AS n FROM users WHERE email = 'asha@raointeriors.test'")).toBe(0);
  });

  test("an unusable timezone or country falls back to Asia/Kolkata and IN; unknown keys are refused", async () => {
    const res = await call("POST", "/api/v1/auth/register", {
      body: { ...newOwner(), timezone: "+05:30", country: "ZZ" },
    });
    expect(res.status).toBe(202);
    const { rows } = await admin.query("SELECT timezone, default_country FROM tenants WHERE name = 'Rao Interiors'");
    expect(rows[0]).toEqual({ timezone: "Asia/Kolkata", default_country: "IN" });

    const extra = await call("POST", "/api/v1/auth/register", { body: { ...newOwner("x@y.test"), role: "admin" } });
    expect(extra.status).toBe(422);
  });

  test("more than 5 sign-ups from one IP in an hour → 429 with Retry-After", async () => {
    for (let i = 0; i < 5; i++) {
      expect((await call("POST", "/api/v1/auth/register", { body: newOwner(`p${i}@x.test`), ip: ip(9) })).status).toBe(
        202,
      );
    }
    const sixth = await call("POST", "/api/v1/auth/register", { body: newOwner("p6@x.test"), ip: ip(9) });
    expect(sixth.status).toBe(429);
    expect(Number(sixth.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  test("more than 3 sign-ups for one email in an hour → 429, from any IP", async () => {
    for (let i = 0; i < 3; i++) {
      expect((await call("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(20 + i) })).status).toBe(202);
    }
    expect((await call("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(30) })).status).toBe(429);
  });

  test("known and unknown emails both take at least the response floor", async () => {
    for (const email of ["brand-new@x.test", DEMO_OWNER]) {
      const start = performance.now();
      const res = await call("POST", "/api/v1/auth/register", { body: newOwner(email) });
      expect(res.status).toBe(202);
      expect(performance.now() - start).toBeGreaterThanOrEqual(RESPONSE_FLOOR_MS);
    }
  });

  test("logs never hold the email address, the token or the link", async () => {
    const lines = await captureLogs(async () => {
      await call("POST", "/api/v1/auth/register", { body: newOwner(), ip: ip(40) });
      await call("POST", "/api/v1/auth/register", { body: newOwner(DEMO_OWNER), ip: ip(41) });
    });
    const { token } = await queuedToken("verify");
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of ["asha@raointeriors.test", DEMO_OWNER, token, "verify-email?token"]) {
      expect(all).not.toContain(secret);
    }
  });
});
