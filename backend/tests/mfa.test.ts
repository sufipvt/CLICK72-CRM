import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_MFA_EMAIL, SEED_MFA_SECRET, SEED_TENANT_IDS } from "../scripts/seed";
import { decryptSecret } from "../src/lib/crypto";
import { hashRecoveryCode } from "../src/modules/auth/credentials";
import {
  type ApiError,
  call,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  freshSeed,
  login,
  markSteppedUp,
  SEED_PASSWORD,
  sessionTokenFrom,
  signedIn,
  totpNow,
} from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails } from "./helpers/auth-email";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Two-step login (step 1.5, D-029): setup, enable, the code step after login, recovery codes, disable.

const [demoId] = SEED_TENANT_IDS as [string];
let admin: Client;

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

/** A code that has not been used yet: replay protection refuses a second code for the same step. */
async function freshCode(email: string, secret: string): Promise<string> {
  await admin.query("UPDATE users SET mfa_last_step = NULL WHERE email = $1", [email]);
  return totpNow(secret);
}

async function userRow(email: string) {
  const { rows } = await admin.query(
    `SELECT mfa_secret, mfa_enabled_at, mfa_recovery_codes, mfa_last_step, failed_login_count, locked_until
     FROM users WHERE email = $1`,
    [email],
  );
  return rows[0];
}

const post = <T = ApiError>(path: string, cookie: string, body?: unknown) =>
  callJson<T & ApiError>("POST", path, { cookie, body });

/** Setup + enable for a seed user without MFA. Returns the new cookie, the secret and the recovery codes. */
async function turnOn(email: string) {
  const cookie = await signedIn(email);
  // The cookie is rotated by enable; callers sign in again (signInWithCode) when they need a session.
  const setup = await post<{ secret: string; otpauthUri: string }>("/api/v1/me/mfa/setup", cookie, {
    password: SEED_PASSWORD,
  });
  expect(setup.status).toBe(200);
  const enable = await callJson<{ recoveryCodes: string[] } & ApiError>("POST", "/api/v1/me/mfa/enable", {
    cookie,
    body: { code: totpNow(setup.body.secret) },
  });
  expect(enable.status).toBe(200);
  return { secret: setup.body.secret, codes: enable.body.recoveryCodes };
}

describe("setup and enable", () => {
  test("setup needs the right password; a wrong one is counted like a sign-in failure", async () => {
    const cookie = await signedIn(DEMO_OWNER);
    const wrong = await post("/api/v1/me/mfa/setup", cookie, { password: "not-the-password" });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields?.[0]?.path).toBe("password");
    expect((await userRow(DEMO_OWNER)).failed_login_count).toBe(1);
    expect((await userRow(DEMO_OWNER)).mfa_secret).toBeNull();

    const ok = await post<{ secret: string; otpauthUri: string }>("/api/v1/me/mfa/setup", cookie, {
      password: SEED_PASSWORD,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(ok.body.otpauthUri).toContain(`secret=${ok.body.secret}`);
    const row = await userRow(DEMO_OWNER);
    // Pending: stored encrypted, sign-in unchanged.
    expect(row.mfa_secret).toStartWith("v1:");
    expect(row.mfa_secret).not.toContain(ok.body.secret);
    expect(row.mfa_enabled_at).toBeNull();
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
  });

  test("enable: a wrong code → 422; the right one turns it on, ends other sessions, rotates and keeps this one signed in", async () => {
    const other = await signedIn(DEMO_OWNER, { ip: "198.51.100.7" });
    const cookie = await signedIn(DEMO_OWNER);
    const setup = await post<{ secret: string }>("/api/v1/me/mfa/setup", cookie, { password: SEED_PASSWORD });
    expect((await post("/api/v1/me/mfa/enable", cookie, { code: "000000" })).status).toBe(422);

    const res = await callJson<{ recoveryCodes: string[] }>("POST", "/api/v1/me/mfa/enable", {
      cookie,
      body: { code: totpNow(setup.body.secret) },
    });
    expect(res.status).toBe(200);
    expect(res.body.recoveryCodes).toHaveLength(10);

    const row = await userRow(DEMO_OWNER);
    expect(row.mfa_enabled_at).not.toBeNull();
    expect(row.mfa_recovery_codes).toHaveLength(10);
    for (const stored of row.mfa_recovery_codes) expect(stored).toMatch(/^[0-9a-f]{64}$/);
    for (const code of res.body.recoveryCodes) expect(JSON.stringify(row)).not.toContain(code);

    // Cookie rotated: the old token is dead, the new one is fully signed in (session marked verified).
    const fresh = await callJson("GET", "/api/v1/me", { cookie });
    expect(fresh.status).toBe(401);
    const { rows } = await admin.query("SELECT revoke_reason FROM sessions WHERE revoked_at IS NOT NULL");
    expect(rows).toEqual([{ revoke_reason: "mfa_enabled" }]);
    expect((await callJson("GET", "/api/v1/me", { cookie: other })).status).toBe(401);

    const jobs = await queuedAuthEmails();
    expect(jobs.map((j) => j.data)).toEqual([expect.objectContaining({ kind: "notice", template: "mfa_enabled" })]);
  });

  test("recovery codes are stored as peppered hashes, never as the plain codes", async () => {
    const { codes } = await turnOn(DEMO_OWNER);
    const stored: string[] = (await userRow(DEMO_OWNER)).mfa_recovery_codes;
    expect(stored).toHaveLength(10);
    for (const code of codes) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(code.replace("-", ""));
    }
    // Each stored value is the HMAC of one code, in the same order.
    expect(stored).toEqual(codes.map(hashRecoveryCode));
  });

  test("after enable, /me works with the new cookie and shows mfaEnabled", async () => {
    const cookie = await signedIn(DEMO_OWNER);
    const setup = await post<{ secret: string }>("/api/v1/me/mfa/setup", cookie, { password: SEED_PASSWORD });
    const res = await rawPost("/api/v1/me/mfa/enable", cookie, { code: totpNow(setup.body.secret) });
    expect(res.status).toBe(200);
    const next = sessionTokenFrom(res) as string;
    const me = await callJson<{ user: { mfaEnabled: boolean } }>("GET", "/api/v1/me", { cookie: next });
    expect(me.status).toBe(200);
    expect(me.body.user.mfaEnabled).toBe(true);
    // The secret is never shown again.
    expect(me.text).not.toContain(setup.body.secret);
  });

  test("setup while MFA is on → 409, and the working secret stays", async () => {
    await turnOn(DEMO_MANAGER);
    const before = (await userRow(DEMO_MANAGER)).mfa_secret;
    const live = await signInWithCode(DEMO_MANAGER, (await userSecret(DEMO_MANAGER)) as string);
    const res = await post("/api/v1/me/mfa/setup", live, { password: SEED_PASSWORD });
    expect(res.status).toBe(409);
    expect((await userRow(DEMO_MANAGER)).mfa_secret).toBe(before);
  });
});

describe("the code step after login (POST /auth/mfa)", () => {
  test("pending session → 401 MFA_REQUIRED until a code; then signed in with a new cookie", async () => {
    const { token } = await login(SEED_MFA_EMAIL);
    const pending = token as string;
    const me = await callJson<ApiError>("GET", "/api/v1/me", { cookie: pending });
    expect(me.status).toBe(401);
    expect(me.body.error.code).toBe("MFA_REQUIRED");
    expect(me.body.error.fields).toBeUndefined();

    const res = await rawPost("/api/v1/auth/mfa", pending, { code: await freshCode(SEED_MFA_EMAIL, SEED_MFA_SECRET) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recoveryCodesLeft: null });
    const next = sessionTokenFrom(res) as string;
    expect(next).not.toBe(pending);
    expect((await callJson("GET", "/api/v1/me", { cookie: pending })).status).toBe(401);
    expect((await callJson("GET", "/api/v1/me", { cookie: next })).status).toBe(200);
    // Already passed → 409.
    expect((await post("/api/v1/auth/mfa", next, { code: "123456" })).status).toBe(409);
  });

  test("the same code twice is refused (replay), with the same message as a wrong code", async () => {
    const code = await freshCode(SEED_MFA_EMAIL, SEED_MFA_SECRET);
    const first = (await login(SEED_MFA_EMAIL)).token as string;
    expect((await rawPost("/api/v1/auth/mfa", first, { code })).status).toBe(200);

    const second = (await login(SEED_MFA_EMAIL, SEED_PASSWORD, { ip: "198.51.100.20" })).token as string;
    const replay = await post("/api/v1/auth/mfa", second, { code });
    const wrong = await post("/api/v1/auth/mfa", second, { code: code === "000000" ? "111111" : "000000" });
    const unknownRecovery = await post("/api/v1/auth/mfa", second, { recoveryCode: "aaaaa-bbbbb" });
    for (const res of [replay, wrong, unknownRecovery]) {
      expect(res.status).toBe(422);
      expect(res.body.error.message).toBe(replay.body.error.message);
    }
  });

  test("a recovery code works once; the reply says how many are left", async () => {
    const { codes } = await turnOn(DEMO_OWNER);
    const pending = (await login(DEMO_OWNER)).token as string;
    const res = await rawPost("/api/v1/auth/mfa", pending, { recoveryCode: (codes[0] as string).toUpperCase() });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ recoveryCodesLeft: 9 });
    expect((await userRow(DEMO_OWNER)).mfa_recovery_codes).toHaveLength(9);

    const again = (await login(DEMO_OWNER, SEED_PASSWORD, { ip: "198.51.100.21" })).token as string;
    expect((await post("/api/v1/auth/mfa", again, { recoveryCode: codes[0] })).status).toBe(422);
  });

  test("5 wrong codes end the session; wrong codes count toward the account lock across sessions", async () => {
    const first = (await login(SEED_MFA_EMAIL)).token as string;
    for (let i = 1; i <= 4; i++) expect((await post("/api/v1/auth/mfa", first, { code: "000000" })).status).toBe(422);
    const fifth = await post("/api/v1/auth/mfa", first, { code: "000000" });
    expect(fifth.status).toBe(401);
    expect(fifth.body.error.code).toBe("UNAUTHENTICATED");
    const { rows } = await admin.query("SELECT revoke_reason, mfa_failed_count FROM sessions");
    expect(rows).toEqual([{ revoke_reason: "mfa_failures", mfa_failed_count: 5 }]);
    // Signing in again with the password does not reset the count while MFA is on.
    expect((await userRow(SEED_MFA_EMAIL)).failed_login_count).toBe(5);

    // Another IP (the account+IP limit stops this one), 5 more wrong codes: 10 per account per hour → locked.
    const second = (await login(SEED_MFA_EMAIL, SEED_PASSWORD, { ip: "198.51.100.30" })).token as string;
    expect((await userRow(SEED_MFA_EMAIL)).failed_login_count).toBe(5);
    for (let i = 1; i <= 5; i++) {
      const res = await callJson("POST", "/api/v1/auth/mfa", {
        cookie: second,
        ip: "198.51.100.30",
        body: { code: "000000" },
      });
      expect(res.status).toBe(i < 5 ? 422 : 401);
    }
    expect((await userRow(SEED_MFA_EMAIL)).locked_until).not.toBeNull();
    const locked = await login(SEED_MFA_EMAIL, SEED_PASSWORD, { ip: "198.51.100.31" });
    expect(locked.res.status).toBe(429);
    expect(((await locked.res.json()) as ApiError).error.code).toBe("ACCOUNT_LOCKED");
  });

  test("a right code resets the failure count", async () => {
    const pending = (await login(SEED_MFA_EMAIL)).token as string;
    await post("/api/v1/auth/mfa", pending, { code: "000000" });
    expect((await userRow(SEED_MFA_EMAIL)).failed_login_count).toBe(1);
    const res = await rawPost("/api/v1/auth/mfa", pending, { code: await freshCode(SEED_MFA_EMAIL, SEED_MFA_SECRET) });
    expect(res.status).toBe(200);
    expect((await userRow(SEED_MFA_EMAIL)).failed_login_count).toBe(0);
  });
});

describe("disable and new recovery codes", () => {
  test("both need step-up; disable then clears everything and emails", async () => {
    const cookie = await signInWithCode(SEED_MFA_EMAIL, SEED_MFA_SECRET);
    for (const path of ["/api/v1/me/mfa/disable", "/api/v1/me/mfa/recovery-codes"]) {
      const res = await post(path, cookie);
      expect(res.status).toBe(401);
      expect(res.body.error.fields).toEqual([{ path: "stepUp", message: expect.any(String) }]);
    }
    await markSteppedUp(admin, cookie);

    const codes = await post<{ recoveryCodes: string[] }>("/api/v1/me/mfa/recovery-codes", cookie);
    expect(codes.status).toBe(200);
    expect(codes.body.recoveryCodes).toHaveLength(10);
    expect((await userRow(SEED_MFA_EMAIL)).mfa_recovery_codes).toHaveLength(10);

    expect((await post("/api/v1/me/mfa/disable", cookie)).status).toBe(204);
    const row = await userRow(SEED_MFA_EMAIL);
    expect(row).toMatchObject({ mfa_secret: null, mfa_enabled_at: null, mfa_recovery_codes: [], mfa_last_step: null });
    expect((await queuedAuthEmails()).map((j) => j.data)).toEqual([
      expect.objectContaining({ kind: "notice", template: "mfa_disabled" }),
    ]);
    expect((await login(SEED_MFA_EMAIL)).res.status).toBe(200);
    expect(await (await login(SEED_MFA_EMAIL)).res.json()).toEqual({ mfaRequired: false });
  });

  test("new recovery codes: the old ones stop working", async () => {
    const { codes: old } = await turnOn(DEMO_OWNER);
    const cookie = await signInWithCode(DEMO_OWNER, (await userSecret(DEMO_OWNER)) as string);
    await markSteppedUp(admin, cookie);
    expect((await post("/api/v1/me/mfa/recovery-codes", cookie)).status).toBe(200);
    const pending = (await login(DEMO_OWNER, SEED_PASSWORD, { ip: "198.51.100.40" })).token as string;
    expect((await post("/api/v1/auth/mfa", pending, { recoveryCode: old[1] })).status).toBe(422);
  });

  test("disable while a business requires two-step login → 409 naming it", async () => {
    await admin.query(`UPDATE tenants SET settings = '{"mfaRequired": true}' WHERE id = $1`, [demoId]);
    const cookie = await signInWithCode(SEED_MFA_EMAIL, SEED_MFA_SECRET);
    await markSteppedUp(admin, cookie);
    const res = await post("/api/v1/me/mfa/disable", cookie);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe("Demo Business requires two-step login.");
    expect((await userRow(SEED_MFA_EMAIL)).mfa_enabled_at).not.toBeNull();
  });
});

// ---- helpers

/** POST keeping the Response, for the Set-Cookie header (callJson drops headers). */
const rawPost = (path: string, cookie: string, body: unknown) => call("POST", path, { cookie, body });

async function userSecret(email: string): Promise<string | null> {
  const row = await userRow(email);
  return row.mfa_secret ? decryptSecret(row.mfa_secret) : null;
}

/** Password + a fresh code: a fully signed-in cookie for a user with MFA on. */
async function signInWithCode(email: string, secret: string): Promise<string> {
  const pending = (await login(email)).token as string;
  const res = await rawPost("/api/v1/auth/mfa", pending, { code: await freshCode(email, secret) });
  if (res.status !== 200) throw new Error(`Code step failed with ${res.status}`);
  return sessionTokenFrom(res) as string;
}
