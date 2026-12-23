import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { BAD_LINK_MESSAGE, RESPONSE_FLOOR_MS } from "../src/modules/auth/account.service";
import { type ApiError, call, callJson, DEMO_OWNER, freshSeed, login, SEED_PASSWORD, signedIn } from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails, queuedToken } from "./helpers/auth-email";
import { captureLogs } from "./helpers/capture-logs";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

let admin: Client;
const NEW_PASSWORD = "a brand new long passphrase";
const ip = (n: number) => `198.51.100.${n}`;

const forgot = (email: string, opts: { ip?: string } = {}) =>
  callJson("POST", "/api/v1/auth/forgot-password", { body: { email }, ...opts });
const reset = (token: string, password = NEW_PASSWORD) =>
  callJson<ApiError>("POST", "/api/v1/auth/reset-password", { body: { token, password } });

async function forgotAndGetToken(email = DEMO_OWNER): Promise<string> {
  expect((await forgot(email)).status).toBe(202);
  const { token } = await queuedToken("reset");
  await clearAuthEmailJobs();
  return token;
}

async function expectBadLink(res: { status: number; body: ApiError }) {
  expect(res.status).toBe(422);
  expect(res.body.error.message).toBe(BAD_LINK_MESSAGE);
  expect(res.body.error.fields).toEqual([{ path: "token", message: BAD_LINK_MESSAGE }]);
}

async function passwordHash(email = DEMO_OWNER): Promise<string> {
  const { rows } = await admin.query("SELECT password_hash FROM users WHERE email = $1", [email]);
  return rows[0].password_hash;
}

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

describe("POST /api/v1/auth/forgot-password", () => {
  test("the same reply for known and unknown emails; only the known one gets a 30-minute token", async () => {
    const known = await forgot(DEMO_OWNER);
    const unknown = await forgot("nobody@x.test");
    expect(known.status).toBe(202);
    expect(unknown.text).toBe(known.text);

    const jobs = await queuedAuthEmails();
    expect(jobs.map((j) => j.data.kind)).toEqual(["reset"]);
    const { rows } = await admin.query("SELECT expires_at FROM password_resets");
    expect(rows).toHaveLength(1);
    const minutes = (new Date(rows[0].expires_at).getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(29.9);
    expect(minutes).toBeLessThanOrEqual(30);
  });

  test("known and unknown emails both take at least the response floor", async () => {
    for (const email of [DEMO_OWNER, "nobody@x.test"]) {
      const start = performance.now();
      expect((await forgot(email)).status).toBe(202);
      expect(performance.now() - start).toBeGreaterThanOrEqual(RESPONSE_FLOOR_MS);
    }
  });

  test("a user who is no longer active gets the same reply, but no token and no email", async () => {
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    expect((await forgot(DEMO_OWNER)).status).toBe(202);
    expect(await queuedAuthEmails()).toEqual([]);
    const { rows } = await admin.query("SELECT count(*)::int AS n FROM password_resets");
    expect(rows[0].n).toBe(0);
  });

  test("more than 3 per email in an hour → 429 with Retry-After, from any IP", async () => {
    for (let i = 1; i <= 3; i++) expect((await forgot(DEMO_OWNER, { ip: ip(i) })).status).toBe(202);
    const res = await call("POST", "/api/v1/auth/forgot-password", { body: { email: DEMO_OWNER }, ip: ip(4) });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });

  test("logs never hold the email address or the token", async () => {
    const lines = await captureLogs(async () => {
      await forgot(DEMO_OWNER);
      await forgot("nobody@x.test");
    });
    const { token } = await queuedToken("reset");
    const all = lines.join("\n");
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [DEMO_OWNER, "nobody@x.test", token]) expect(all).not.toContain(secret);
  });
});

describe("POST /api/v1/auth/reset-password", () => {
  test("sets the password, ends every session, lifts the lock, emails the person, and works only once", async () => {
    const cookieA = await signedIn(DEMO_OWNER, { ip: ip(1) });
    await signedIn(DEMO_OWNER, { ip: ip(2) });
    await admin.query(
      "UPDATE users SET locked_until = now() + interval '1 hour', failed_login_count = 3 WHERE email = $1",
      [DEMO_OWNER],
    );
    const token = await forgotAndGetToken();

    const res = await reset(token);
    expect(res.status).toBe(204);
    expect(res.text).toBe("");

    const { rows: sessions } = await admin.query(
      "SELECT revoked_at, revoke_reason FROM sessions s JOIN users u ON u.id = s.user_id WHERE u.email = $1",
      [DEMO_OWNER],
    );
    expect(sessions).toHaveLength(2);
    for (const s of sessions) expect(s.revoke_reason).toBe("password_reset");
    expect((await call("GET", "/api/v1/me", { cookie: cookieA })).status).toBe(401);
    // Never signs in: no new session was created.
    const { rows: all } = await admin.query("SELECT count(*)::int AS n FROM sessions");
    expect(all[0].n).toBe(2);

    const { rows } = await admin.query(
      "SELECT locked_until, failed_login_count, password_changed_at FROM users WHERE email = $1",
      [DEMO_OWNER],
    );
    expect(rows[0]).toMatchObject({ locked_until: null, failed_login_count: 0 });
    expect(rows[0].password_changed_at).not.toBeNull();

    expect((await login(DEMO_OWNER, SEED_PASSWORD, { ip: ip(3) })).res.status).toBe(401);
    expect((await login(DEMO_OWNER, NEW_PASSWORD, { ip: ip(3) })).res.status).toBe(200);

    const jobs = await queuedAuthEmails();
    expect(jobs.map((j) => j.data.kind)).toEqual(["password_changed"]);
    const { rows: audits } = await admin.query("SELECT metadata FROM audit_logs WHERE action = 'auth.password_reset'");
    expect(audits[0].metadata).toEqual({ sessionsRevoked: 2 });

    await expectBadLink(await reset(token, "yet another long passphrase"));
  });

  test("a newer token makes the older one stop working", async () => {
    const older = await forgotAndGetToken();
    const newer = await forgotAndGetToken();
    await expectBadLink(await reset(older));
    expect((await reset(newer)).status).toBe(204);
  });

  test("an expired and a random token give the same answer, and change nothing", async () => {
    const token = await forgotAndGetToken();
    const before = await passwordHash();
    await admin.query("UPDATE password_resets SET expires_at = now() - interval '1 minute'");
    await expectBadLink(await reset(token));
    await expectBadLink(await reset("y".repeat(43)));
    expect(await passwordHash()).toBe(before);
  });

  test("a valid token of a user who is no longer active gives the same answer, and changes nothing", async () => {
    const token = await forgotAndGetToken();
    const before = await passwordHash();
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    await expectBadLink(await reset(token));
    expect(await passwordHash()).toBe(before);
  });

  test("a password breaking the rules gives a field message, and the link still works afterwards", async () => {
    const token = await forgotAndGetToken();
    const weak = await reset(token, "1234567890");
    expect(weak.status).toBe(422);
    expect(weak.body.error.fields?.[0]?.path).toBe("password");
    const withLocalPart = await reset(token, "owner-of-the-demo-shop");
    expect(withLocalPart.body.error.fields?.[0]?.path).toBe("password");
    expect((await reset(token)).status).toBe(204);
  });
});

describe("account lock email", () => {
  test("10 failed sign-ins lock the account and queue a lock email with a reset link", async () => {
    for (let i = 1; i <= 10; i++) await login(DEMO_OWNER, "wrong-password", { ip: ip(i) });
    const { tokenId, token } = await queuedToken("locked");
    const { rows } = await admin.query("SELECT id FROM password_resets WHERE used_at IS NULL");
    expect(rows.map((r) => r.id)).toEqual([tokenId]);
    // The link in that email resets the password and lifts the lock.
    expect((await reset(token)).status).toBe(204);
    expect((await login(DEMO_OWNER, NEW_PASSWORD, { ip: ip(20) })).res.status).toBe(200);
  });

  test("a user who is no longer active gets no reset token and no email when the lock is set", async () => {
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    for (let i = 1; i <= 10; i++) await login(DEMO_OWNER, "wrong-password", { ip: ip(i) });
    const { rows } = await admin.query("SELECT locked_until FROM users WHERE email = $1", [DEMO_OWNER]);
    expect(rows[0].locked_until).not.toBeNull();
    expect(await queuedAuthEmails()).toEqual([]);
    const { rows: resets } = await admin.query("SELECT count(*)::int AS n FROM password_resets");
    expect(resets[0].n).toBe(0);
  });
});
