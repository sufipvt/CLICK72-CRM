import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Client } from "pg";
import { SEED_STAFF_EMAIL, SEED_STAFF_MFA_SECRET } from "../scripts/seed";
import { getSessionCookieName } from "../src/lib/cookies";
import { redis } from "../src/lib/redis";
import { type ApiError, DEMO_OWNER, freshSeed, login, SEED_PASSWORD, totpNow } from "./helpers/auth";
import {
  staffCall,
  staffCookieHeader,
  staffLogin,
  staffPending,
  staffSessionRow,
  staffSignedIn,
  staffTokenFrom,
} from "./helpers/platform";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Click 72 staff sign-in (step 1.6, D-030).

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const ip = (n: number) => `198.51.100.${n}`;
let admin: Client;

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

const staffRow = async () => (await admin.query("SELECT * FROM platform_admins")).rows[0];
const errorOf = async (res: Response) => ((await res.json()) as ApiError).error;
const me = async (cookie: string) => (await staffCall("GET", "/me", { cookie })).status;
const sendCode = (cookie: string, code: string, from?: string) =>
  staffCall("POST", "/auth/mfa", { cookie, ip: from, body: { code } });

/** Six digits that are not a valid code now or one step away. */
function wrongCode(): string {
  const valid = [-2, -1, 0, 1, 2].map((o) => totpNow(SEED_STAFF_MFA_SECRET, o));
  return ["000000", "111111", "222222", "333333", "444444", "555555"].find((c) => !valid.includes(c)) as string;
}

async function auditRows() {
  const { rows } = await admin.query("SELECT * FROM platform_audit_logs ORDER BY created_at, id");
  return rows;
}

describe("POST /platform/auth/login", () => {
  test("the right password always asks for the code; /me stays closed until it is given", async () => {
    const { res, token } = await staffLogin();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ mfaRequired: true });
    const cookie = staffCookieHeader(res);
    for (const part of ["HttpOnly", "SameSite=Lax", "Path=/", "Max-Age=600"]) expect(cookie).toContain(part);

    const before = await staffCall("GET", "/me", { cookie: token as string });
    expect(before.status).toBe(401);
    expect((await errorOf(before)).code).toBe("MFA_REQUIRED");

    const verified = await sendCode(token as string, totpNow(SEED_STAFF_MFA_SECRET));
    expect(verified.status).toBe(204);
    const after = await staffCall("GET", "/me", { cookie: staffTokenFrom(verified) as string });
    expect(after.status).toBe(200);
    expect(await after.json()).toEqual({
      id: (await staffRow()).id,
      email: SEED_STAFF_EMAIL,
      name: "Demo Staff",
      role: "support",
    });
  });

  test("wrong password, unknown email and inactive staff get the same 401", async () => {
    const answers = [
      await staffLogin(SEED_STAFF_EMAIL, "not-the-password"),
      await staffLogin("nobody@click72.test", "not-the-password"),
    ];
    await admin.query("UPDATE platform_admins SET status = 'disabled'");
    answers.push(await staffLogin());
    for (const { res, token } of answers) {
      expect(res.status).toBe(401);
      expect(token).toBeNull();
      expect({ ...(await errorOf(res)), requestId: "" }).toEqual({
        code: "UNAUTHENTICATED",
        message: "Email or password is incorrect.",
        requestId: "",
      });
    }
  });

  test("10 failures lock the account for 15 minutes; only the right password learns of it; the lock runs out", async () => {
    for (let i = 1; i <= 10; i++) {
      expect((await staffLogin(SEED_STAFF_EMAIL, "wrong-password", { ip: ip(i) })).res.status).toBe(401);
    }
    expect((await staffLogin(SEED_STAFF_EMAIL, "wrong-password", { ip: ip(11) })).res.status).toBe(401);
    const locked = (await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD, { ip: ip(12) })).res;
    expect(locked.status).toBe(429);
    expect((await errorOf(locked)).code).toBe("ACCOUNT_LOCKED");
    const retryAfter = Number(locked.headers.get("Retry-After"));
    expect(retryAfter).toBeGreaterThan(14 * 60);
    expect(retryAfter).toBeLessThanOrEqual(15 * 60);
    expect((await auditRows()).filter((r) => r.action === "platform_auth.locked")).toHaveLength(1);

    await admin.query("UPDATE platform_admins SET locked_until = now() - interval '1 second'");
    await staffSignedIn(admin, ip(13));
    expect(await staffRow()).toMatchObject({ locked_until: null, failed_login_count: 0 });
  });

  test("the same account and IP is stopped after 5 failures, and one IP after 30 attempts", async () => {
    for (let i = 0; i < 5; i++) await staffLogin(SEED_STAFF_EMAIL, "wrong-password");
    const sixth = (await staffLogin()).res;
    expect(sixth.status).toBe(429);
    expect((await errorOf(sixth)).code).toBe("RATE_LIMITED");

    for (let i = 0; i < 30; i++) {
      const { res } = await staffLogin(`nobody${i}@click72.test`, "wrong-password", { ip: ip(1) });
      expect(res.status).toBe(401);
    }
    expect((await staffLogin("other@click72.test", "wrong-password", { ip: ip(1) })).res.status).toBe(429);
  });

  test("staff and customer limits are counted apart", async () => {
    for (let i = 0; i < 5; i++) await staffLogin(DEMO_OWNER, "wrong-password");
    expect((await staffLogin(DEMO_OWNER, "wrong-password")).res.status).toBe(429);
    expect((await login(DEMO_OWNER)).res.status).toBe(200);
  });

  test("signing in again on the same browser ends the old staff session", async () => {
    const first = await staffSignedIn(admin);
    const { token } = await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD, {
      headers: { Cookie: `${getSessionCookieName("admin")}=${first}` },
    });
    expect(token).not.toBe(first);
    expect(await me(first)).toBe(401);
    expect((await staffSessionRow(admin, first)).revoke_reason).toBe("replaced_by_login");
  });

  describe("with Redis unreachable", () => {
    let spies: { mockRestore(): void }[] = [];
    beforeEach(() => {
      const down = () => Promise.reject(new Error("Redis is down (test)"));
      spies = (["eval", "get", "pttl", "del"] as const).map((m) => spyOn(redis, m).mockImplementation(down as never));
    });
    afterEach(() => {
      for (const s of spies) s.mockRestore();
    });

    test("the Postgres count locks the account", async () => {
      await admin.query("UPDATE platform_admins SET failed_login_count = 9");
      expect((await staffLogin(SEED_STAFF_EMAIL, "wrong-password")).res.status).toBe(401);
      const locked = (await staffLogin()).res;
      expect((await errorOf(locked)).code).toBe("ACCOUNT_LOCKED");
    });
  });
});

describe("POST /platform/auth/mfa", () => {
  test("replaces the token; a session that already passed gets 409", async () => {
    const pending = await staffPending();
    const res = await sendCode(pending, totpNow(SEED_STAFF_MFA_SECRET));
    const token = staffTokenFrom(res) as string;
    expect(token).not.toBe(pending);
    expect(await me(pending)).toBe(401);
    expect(await me(token)).toBe(200);
    expect((await sendCode(token, wrongCode())).status).toBe(409);
  });

  test("a code works once, and not two steps early or late", async () => {
    const code = totpNow(SEED_STAFF_MFA_SECRET);
    expect((await sendCode(await staffPending(), code)).status).toBe(204);
    const second = await staffPending();
    const replay = await sendCode(second, code);
    expect(replay.status).toBe(422);
    expect((await errorOf(replay)).fields?.[0]?.path).toBe("code");

    await admin.query("UPDATE platform_admins SET mfa_last_step = NULL");
    // A step may pass between making the code and checking it, which only moves -2 further away; +2 could come
    // within reach, so it is taken 3 steps ahead.
    for (const offset of [-2, 3]) {
      expect((await sendCode(second, totpNow(SEED_STAFF_MFA_SECRET, offset))).status).toBe(422);
    }
  });

  test("the 5th wrong code ends the session, and wrong codes across sessions lock the account", async () => {
    const first = await staffPending(ip(1));
    for (let i = 1; i <= 5; i++) expect((await sendCode(first, wrongCode(), ip(1))).status).toBe(i < 5 ? 422 : 401);
    expect((await staffSessionRow(admin, first)).revoke_reason).toBe("mfa_failures");
    expect((await sendCode(first, totpNow(SEED_STAFF_MFA_SECRET), ip(2))).status).toBe(401);

    // The right password alone does not reset the count.
    const second = await staffPending(ip(2));
    expect((await staffRow()).failed_login_count).toBe(5);
    for (let i = 1; i <= 5; i++) await sendCode(second, wrongCode(), ip(2));
    const locked = (await staffLogin(SEED_STAFF_EMAIL, SEED_PASSWORD, { ip: ip(3) })).res;
    expect((await errorOf(locked)).code).toBe("ACCOUNT_LOCKED");
  });

  test("a lock also stops the code step of a session that is already waiting", async () => {
    const pending = await staffPending();
    await admin.query("UPDATE platform_admins SET locked_until = now() + interval '5 minutes'");
    const res = await sendCode(pending, totpNow(SEED_STAFF_MFA_SECRET));
    expect(res.status).toBe(429);
    expect((await errorOf(res)).code).toBe("ACCOUNT_LOCKED");
  });

  test("guesses sent at the same moment still get 5 tries in total", async () => {
    const pending = await staffPending();
    // Different IPs, so the account+IP limit is not what stops them.
    await Promise.all(Array.from({ length: 12 }, (_, i) => sendCode(pending, wrongCode(), ip(i + 1))));
    const { rows } = await admin.query("SELECT mfa_failed_count, revoke_reason FROM platform_sessions");
    expect(rows).toEqual([{ mfa_failed_count: 5, revoke_reason: "mfa_failures" }]);
    expect((await auditRows()).filter((r) => r.action === "platform_auth.mfa_failed")).toHaveLength(5);
  });
});

describe("a session waiting for its code lasts 10 minutes", () => {
  const age = (minutes: number) =>
    admin.query(
      `UPDATE platform_sessions SET created_at = created_at - $1::interval, last_seen_at = last_seen_at - $1::interval,
       idle_expires_at = idle_expires_at - $1::interval, absolute_expires_at = absolute_expires_at - $1::interval`,
      [`${minutes} minutes`],
    );

  test("stored as login + 10 minutes, and using it does not stretch that", async () => {
    const pending = await staffPending();
    const row = await staffSessionRow(admin, pending);
    expect(row.absolute_expires_at.getTime() - row.created_at.getTime()).toBe(10 * MINUTE);
    expect(row.idle_expires_at).toEqual(row.absolute_expires_at);

    await age(5);
    expect(await me(pending)).toBe(401);
    const later = await staffSessionRow(admin, pending);
    expect(later.last_seen_at.getTime()).toBeGreaterThan(later.created_at.getTime());
    expect(later.absolute_expires_at.getTime() - later.created_at.getTime()).toBe(10 * MINUTE);
    expect(later.idle_expires_at).toEqual(later.absolute_expires_at);
  });

  test("a code at 9 minutes works and extends it to 12 hours from the login", async () => {
    const pending = await staffPending();
    await age(9);
    const res = await sendCode(pending, totpNow(SEED_STAFF_MFA_SECRET));
    expect(res.status).toBe(204);
    const row = await staffSessionRow(admin, staffTokenFrom(res) as string);
    expect(row.absolute_expires_at.getTime() - row.created_at.getTime()).toBe(12 * HOUR);
    expect(row.idle_expires_at.getTime() - row.last_seen_at.getTime()).toBe(30 * MINUTE);
    const maxAge = Number(/Max-Age=(\d+)/.exec(staffCookieHeader(res))?.[1]);
    expect(maxAge).toBeGreaterThan(12 * 3600 - 10 * 60);
    expect(maxAge).toBeLessThanOrEqual(12 * 3600 - 9 * 60);
  });

  test("after 10 minutes the right code and logout get 401", async () => {
    const pending = await staffPending();
    await age(11);
    const res = await sendCode(pending, totpNow(SEED_STAFF_MFA_SECRET));
    expect(res.status).toBe(401);
    expect((await errorOf(res)).code).toBe("UNAUTHENTICATED");
    expect((await staffCall("POST", "/auth/logout", { cookie: pending })).status).toBe(401);
  });
});

describe("staff sessions", () => {
  const set = (sql: string) => admin.query(`UPDATE platform_sessions SET ${sql}`);

  test("end after 30 minutes without activity; activity slides that, written at most once a minute", async () => {
    const token = await staffSignedIn(admin);
    await set("last_seen_at = now() - interval '50 seconds', idle_expires_at = now() + interval '10 minutes'");
    const before = await staffSessionRow(admin, token);
    expect(await me(token)).toBe(200);
    expect(await staffSessionRow(admin, token)).toEqual(before);

    await set("last_seen_at = now() - interval '61 seconds'");
    expect(await me(token)).toBe(200);
    const row = await staffSessionRow(admin, token);
    expect(row.idle_expires_at.getTime() - row.last_seen_at.getTime()).toBe(30 * MINUTE);

    await set("idle_expires_at = now() - interval '1 second'");
    expect(await me(token)).toBe(401);
  });

  test("end 12 hours after login however active, and sliding never goes past that", async () => {
    const token = await staffSignedIn(admin);
    await set("last_seen_at = now() - interval '2 minutes', absolute_expires_at = now() + interval '5 minutes'");
    expect(await me(token)).toBe(200);
    const row = await staffSessionRow(admin, token);
    expect(row.idle_expires_at).toEqual(row.absolute_expires_at);
    await set("absolute_expires_at = now() - interval '1 second', idle_expires_at = now() + interval '20 minutes'");
    expect(await me(token)).toBe(401);
  });

  test("stop at once when the staff member is disabled", async () => {
    const token = await staffSignedIn(admin);
    await admin.query("UPDATE platform_admins SET status = 'disabled'");
    expect(await me(token)).toBe(401);
  });

  test("logout works signed in and while waiting for the code, and clears the cookie", async () => {
    for (const token of [await staffSignedIn(admin), await staffPending()]) {
      const res = await staffCall("POST", "/auth/logout", { cookie: token });
      expect(res.status).toBe(204);
      expect(staffCookieHeader(res)).toContain("Max-Age=0");
      expect(await me(token)).toBe(401);
      expect((await staffSessionRow(admin, token)).revoke_reason).toBe("logout");
    }
  });
});

describe("platform_audit_logs", () => {
  test("has a row for every event, without an email or password", async () => {
    await staffLogin("nobody@click72.test", "wrong-password");
    await staffLogin(SEED_STAFF_EMAIL, "wrong-password");
    const pending = await staffPending();
    await sendCode(pending, wrongCode());
    const done = await sendCode(pending, totpNow(SEED_STAFF_MFA_SECRET));
    await staffCall("POST", "/auth/logout", { cookie: staffTokenFrom(done) as string });

    const rows = await auditRows();
    const staffId = (await staffRow()).id;
    expect(rows.map((r) => [r.action, r.platform_admin_id, r.metadata.reason])).toEqual([
      ["platform_auth.login_failed", null, "unknown_email"],
      ["platform_auth.login_failed", staffId, "wrong_password"],
      ["platform_auth.login", staffId, undefined],
      ["platform_auth.mfa_failed", staffId, "wrong_code"],
      ["platform_auth.mfa_verified", staffId, undefined],
      ["platform_auth.logout", staffId, undefined],
    ]);
    for (const row of rows.filter((r) => r.metadata.reason)) expect(row.metadata.emailHash).toMatch(/^[0-9a-f]{64}$/);
    for (const row of rows) expect(row.request_id).toBeTruthy();
    const text = JSON.stringify(rows);
    for (const secret of ["@", "wrong-password", SEED_PASSWORD, pending]) expect(text).not.toContain(secret);
  });
});
