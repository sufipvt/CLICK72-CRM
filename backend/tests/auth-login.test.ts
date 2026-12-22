import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Client } from "pg";
import { DUMMY_PASSWORD_HASH, needsRehash, verifyPassword } from "../src/lib/password";
import { redis } from "../src/lib/redis";
import {
  call,
  DEFAULT_IP,
  DEMO_MANAGER,
  DEMO_OWNER,
  freshSeed,
  login,
  SEED_PASSWORD,
  sessionTokenFrom,
  setCookieHeader,
  signedIn,
} from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

type ErrorBody = { error: { code: string; message: string; requestId: string } };

let admin: Client;

async function userRow(email: string) {
  const { rows } = await admin.query(
    "SELECT id, failed_login_count, locked_until, password_hash, last_login_at FROM users WHERE email = $1",
    [email],
  );
  return rows[0];
}

async function auditActions(): Promise<string[]> {
  const { rows } = await admin.query("SELECT action FROM audit_logs ORDER BY created_at, id");
  return rows.map((r) => r.action);
}

const ip = (n: number) => `198.51.100.${n}`;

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

describe("POST /api/v1/auth/login", () => {
  test("right password → 200, a secure cookie, a session row holding only the token hash, an audit row", async () => {
    const { res, token } = await login(DEMO_OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mfaRequired: false });

    const cookie = setCookieHeader(res);
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("Path=/");
    expect(cookie).not.toContain("Domain=");
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const { rows } = await admin.query("SELECT encode(token_hash, 'hex') AS h, user_agent, ip FROM sessions");
    expect(rows).toHaveLength(1);
    expect(rows[0].h).not.toContain(Buffer.from(token as string).toString("hex"));

    const user = await userRow(DEMO_OWNER);
    expect(user.last_login_at).not.toBeNull();
    expect(await auditActions()).toEqual(["auth.login"]);
  });

  test("wrong password and unknown email give the same status, code and message", async () => {
    const wrong = await login(DEMO_OWNER, "not-the-password");
    const unknown = await login("nobody@demo.click72.test", "not-the-password");
    expect(wrong.res.status).toBe(401);
    expect(unknown.res.status).toBe(401);
    const a = (await wrong.res.json()) as ErrorBody;
    const b = (await unknown.res.json()) as ErrorBody;
    expect({ ...a.error, requestId: "" }).toEqual({ ...b.error, requestId: "" });
    expect(a.error).toMatchObject({ code: "UNAUTHENTICATED", message: "Email or password is incorrect." });
    expect(wrong.token).toBeNull();
    expect(unknown.token).toBeNull();
  });

  test("failures are audited with the email hashed, never in plain text", async () => {
    await login(DEMO_OWNER, "not-the-password");
    await login("nobody@demo.click72.test", "not-the-password");
    const { rows } = await admin.query(
      "SELECT action, host(ip) AS ip, metadata, actor_user_id FROM audit_logs WHERE action = 'auth.login_failed' ORDER BY created_at",
    );
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row.metadata.emailHash).toMatch(/^[0-9a-f]{64}$/);
      expect(JSON.stringify(row)).not.toContain("@");
      expect(row.ip).toBe(DEFAULT_IP);
    }
    expect(rows.map((r) => r.metadata.reason)).toEqual(["wrong_password", "unknown_email"]);
    expect(rows[1].actor_user_id).toBeNull();
  });

  test("the 6th attempt for the same account and IP inside 15 minutes → 429 RATE_LIMITED", async () => {
    for (let i = 0; i < 5; i++) expect((await login(DEMO_OWNER, "wrong-password")).res.status).toBe(401);
    const sixth = await login(DEMO_OWNER, SEED_PASSWORD);
    expect(sixth.res.status).toBe(429);
    expect(((await sixth.res.json()) as ErrorBody).error.code).toBe("RATE_LIMITED");
    expect(Number(sixth.res.headers.get("Retry-After"))).toBeGreaterThan(0);
    // Another IP is not affected by this pair's cooldown.
    expect((await login(DEMO_OWNER, SEED_PASSWORD, { ip: ip(99) })).res.status).toBe(200);
  });

  test("an unknown email hits the same account+IP cooldown, so the limit reveals nothing", async () => {
    for (let i = 0; i < 5; i++) await login("nobody@demo.click72.test", "wrong-password");
    expect((await login("nobody@demo.click72.test", "wrong-password")).res.status).toBe(429);
  });

  test("more than 30 attempts from one IP in 15 minutes → 429, whatever the accounts", async () => {
    for (let i = 0; i < 30; i++) {
      expect((await login(`nobody${i}@demo.click72.test`, "wrong-password")).res.status).toBe(401);
    }
    const res = (await login(DEMO_OWNER, SEED_PASSWORD)).res;
    expect(res.status).toBe(429);
    expect(((await res.json()) as ErrorBody).error.code).toBe("RATE_LIMITED");
  });

  test("10 failures from different IPs lock the account in Postgres and reset the fallback counter", async () => {
    for (let i = 1; i <= 10; i++)
      expect((await login(DEMO_OWNER, "wrong-password", { ip: ip(i) })).res.status).toBe(401);

    const user = await userRow(DEMO_OWNER);
    expect(user.locked_until).not.toBeNull();
    const lockMs = new Date(user.locked_until).getTime() - Date.now();
    expect(lockMs).toBeGreaterThan(59 * 60_000);
    expect(lockMs).toBeLessThanOrEqual(60 * 60_000);
    expect(user.failed_login_count).toBe(0);
    expect(await auditActions()).toContain("auth.locked");

    // 11th failure: still the generic answer, and the lock is not pushed further out.
    const eleventh = await login(DEMO_OWNER, "wrong-password", { ip: ip(11) });
    expect(eleventh.res.status).toBe(401);
    expect(((await eleventh.res.json()) as ErrorBody).error.code).toBe("UNAUTHENTICATED");
    expect((await userRow(DEMO_OWNER)).locked_until).toEqual(user.locked_until);
  });

  test("a locked account with the right password → 429 ACCOUNT_LOCKED with Retry-After, and no session", async () => {
    for (let i = 1; i <= 10; i++) await login(DEMO_OWNER, "wrong-password", { ip: ip(i) });
    const res = (await login(DEMO_OWNER, SEED_PASSWORD, { ip: ip(50) })).res;
    expect(res.status).toBe(429);
    expect(((await res.json()) as ErrorBody).error.code).toBe("ACCOUNT_LOCKED");
    const retryAfter = Number(res.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(3500);
    expect(retryAfter).toBeLessThanOrEqual(3600);
    expect(sessionTokenFrom(res)).toBeNull();
    expect((await admin.query("SELECT count(*)::int AS n FROM sessions")).rows[0].n).toBe(0);
  });

  test("the lock outlives Redis: counters gone, Postgres still says locked", async () => {
    await admin.query("UPDATE users SET locked_until = now() + interval '30 minutes' WHERE email = $1", [DEMO_OWNER]);
    const res = (await login(DEMO_OWNER, SEED_PASSWORD)).res;
    expect(res.status).toBe(429);
    expect(((await res.json()) as ErrorBody).error.code).toBe("ACCOUNT_LOCKED");
  });

  test("an expired lock no longer blocks, and success clears it", async () => {
    await admin.query("UPDATE users SET locked_until = now() - interval '1 minute' WHERE email = $1", [DEMO_OWNER]);
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
    expect((await userRow(DEMO_OWNER)).locked_until).toBeNull();
  });

  test("success resets the failure count", async () => {
    for (let i = 0; i < 3; i++) await login(DEMO_OWNER, "wrong-password");
    expect((await userRow(DEMO_OWNER)).failed_login_count).toBe(3);
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
    expect((await userRow(DEMO_OWNER)).failed_login_count).toBe(0);
    // The account+IP window was cleared too: five fresh failures are allowed before the cooldown.
    for (let i = 0; i < 5; i++) expect((await login(DEMO_OWNER, "wrong-password")).res.status).toBe(401);
  });

  test("with Redis up, an old failed_login_count does not lock (typos spread over months)", async () => {
    await admin.query("UPDATE users SET failed_login_count = 9 WHERE email = $1", [DEMO_OWNER]);
    expect((await login(DEMO_OWNER, "wrong-password")).res.status).toBe(401);
    const user = await userRow(DEMO_OWNER);
    expect(user.failed_login_count).toBe(10);
    expect(user.locked_until).toBeNull();
  });

  describe("with Redis unreachable", () => {
    const down = () => Promise.reject(new Error("Redis is down (test)"));
    let spies: { mockRestore(): void }[] = [];

    beforeEach(() => {
      spies = [
        spyOn(redis, "eval").mockImplementation(down as never),
        spyOn(redis, "get").mockImplementation(down as never),
        spyOn(redis, "pttl").mockImplementation(down as never),
        spyOn(redis, "del").mockImplementation(down as never),
      ];
    });
    afterEach(() => {
      for (const s of spies) s.mockRestore();
    });

    test("login still works (fails open)", async () => {
      expect((await login(DEMO_OWNER)).res.status).toBe(200);
    });

    test("failed_login_count reaching 10 locks the account, and the counter resets on lock", async () => {
      await admin.query("UPDATE users SET failed_login_count = 9 WHERE email = $1", [DEMO_OWNER]);
      expect((await login(DEMO_OWNER, "wrong-password")).res.status).toBe(401);
      const user = await userRow(DEMO_OWNER);
      expect(user.locked_until).not.toBeNull();
      expect(user.failed_login_count).toBe(0);
      const { rows } = await admin.query("SELECT metadata FROM audit_logs WHERE action = 'auth.locked'");
      expect(rows[0].metadata.counter).toBe("postgres");
    });
  });

  test("logging in again with a valid cookie revokes the old session first", async () => {
    const first = await signedIn(DEMO_OWNER);
    const { res, token: second } = await login(DEMO_MANAGER, SEED_PASSWORD, { cookie: first });
    expect(res.status).toBe(200);
    expect(second).not.toBe(first);

    expect((await call("GET", "/api/v1/me", { cookie: first })).status).toBe(401);
    const me = await call("GET", "/api/v1/me", { cookie: second as string });
    expect(me.status).toBe(200);
    const { rows } = await admin.query("SELECT revoke_reason FROM sessions WHERE revoked_at IS NOT NULL");
    expect(rows).toEqual([{ revoke_reason: "replaced_by_login" }]);
  });

  test("a garbage cookie on login is ignored", async () => {
    expect((await login(DEMO_OWNER, SEED_PASSWORD, { cookie: "not-a-session" })).res.status).toBe(200);
  });

  test("a user with MFA on gets mfaRequired and a session that only logout accepts", async () => {
    await admin.query("UPDATE users SET mfa_enabled_at = now() WHERE email = $1", [DEMO_OWNER]);
    const { res, token } = await login(DEMO_OWNER);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mfaRequired: true });
    expect(token).not.toBeNull();

    const me = await call("GET", "/api/v1/me", { cookie: token as string });
    expect(me.status).toBe(401);
    expect(((await me.json()) as ErrorBody).error.code).toBe("MFA_REQUIRED");

    // Cancel on the code screen: logout accepts the MFA-pending session.
    expect((await call("POST", "/api/v1/auth/logout", { cookie: token as string })).status).toBe(204);
    const after = await call("GET", "/api/v1/me", { cookie: token as string });
    expect(((await after.json()) as ErrorBody).error.code).toBe("UNAUTHENTICATED");
  });

  test("a disabled user with the right password gets the generic error", async () => {
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    const res = (await login(DEMO_OWNER)).res;
    expect(res.status).toBe(401);
    expect(((await res.json()) as ErrorBody).error.message).toBe("Email or password is incorrect.");
  });

  test("an unverified email may sign in", async () => {
    await admin.query("UPDATE users SET email_verified_at = NULL WHERE email = $1", [DEMO_OWNER]);
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
  });

  test("email is matched without regard to case or surrounding spaces", async () => {
    expect((await login("  Owner@Demo.Click72.TEST ")).res.status).toBe(200);
  });

  test("a hash made with old Argon2 settings is re-hashed on login", async () => {
    const old = await Bun.password.hash(SEED_PASSWORD, { algorithm: "argon2id", memoryCost: 8192, timeCost: 1 });
    await admin.query("UPDATE users SET password_hash = $1 WHERE email = $2", [old, DEMO_OWNER]);
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
    const { password_hash } = await userRow(DEMO_OWNER);
    expect(password_hash).not.toBe(old);
    expect(needsRehash(password_hash)).toBe(false);
    expect(await verifyPassword(SEED_PASSWORD, password_hash)).toBe(true);
  });

  test("the dummy hash uses today's Argon2 settings, so unknown emails cost the same time", () => {
    expect(needsRehash(DUMMY_PASSWORD_HASH)).toBe(false);
  });

  test("unknown keys and missing fields are rejected (strict body)", async () => {
    const extra = await call("POST", "/api/v1/auth/login", {
      body: { email: DEMO_OWNER, password: SEED_PASSWORD, remember: true },
    });
    expect(extra.status).toBe(422);
    const missing = await call("POST", "/api/v1/auth/login", { body: { email: DEMO_OWNER } });
    expect(missing.status).toBe(422);
    const tooLong = await call("POST", "/api/v1/auth/login", {
      body: { email: DEMO_OWNER, password: "x".repeat(129) },
    });
    expect(tooLong.status).toBe(422);
  });

  test("login without X-C72-Client: 1 → 403 (login CSRF)", async () => {
    const res = await call("POST", "/api/v1/auth/login", {
      client: false,
      body: { email: DEMO_OWNER, password: SEED_PASSWORD },
    });
    expect(res.status).toBe(403);
    expect(((await res.json()) as ErrorBody).error.code).toBe("FORBIDDEN");
  });

  test("the session token never appears in a response body", async () => {
    const { res, token } = await login(DEMO_OWNER);
    expect(await res.text()).not.toContain(token as string);
    const me = await call("GET", "/api/v1/me", { cookie: token as string });
    expect(await me.text()).not.toContain(token as string);
  });
});
