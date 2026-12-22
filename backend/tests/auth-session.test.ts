import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { call, DEMO_OWNER, freshSeed, setCookieHeader, signedIn } from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

type ErrorBody = { error: { code: string } };

let admin: Client;
let token: string;

const me = () => call("GET", "/api/v1/me", { cookie: token });

async function session() {
  const { rows } = await admin.query("SELECT * FROM sessions");
  expect(rows).toHaveLength(1);
  return rows[0];
}

async function expectUnauthenticated(res: Response) {
  expect(res.status).toBe(401);
  expect(((await res.json()) as ErrorBody).error.code).toBe("UNAUTHENTICATED");
}

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  token = await signedIn(DEMO_OWNER);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("session middleware", () => {
  test("a live session passes", async () => {
    expect((await me()).status).toBe(200);
  });

  test("no cookie, or an unknown token → 401", async () => {
    await expectUnauthenticated(await call("GET", "/api/v1/me"));
    await expectUnauthenticated(await call("GET", "/api/v1/me", { cookie: "x".repeat(43) }));
  });

  test("idle-expired → 401", async () => {
    await admin.query("UPDATE sessions SET idle_expires_at = now() - interval '1 second'");
    await expectUnauthenticated(await me());
  });

  test("absolute-expired → 401, even with a fresh idle expiry", async () => {
    await admin.query(
      "UPDATE sessions SET absolute_expires_at = now() - interval '1 second', idle_expires_at = now() + interval '1 hour'",
    );
    await expectUnauthenticated(await me());
  });

  test("revoked → 401", async () => {
    await admin.query("UPDATE sessions SET revoked_at = now(), revoke_reason = 'test'");
    await expectUnauthenticated(await me());
  });

  test("a deactivated user → 401", async () => {
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    await expectUnauthenticated(await me());
  });

  test("new sessions get 12 h idle and 7 days absolute expiry", async () => {
    const s = await session();
    const idleH = (new Date(s.idle_expires_at).getTime() - new Date(s.created_at).getTime()) / 3_600_000;
    const absD = (new Date(s.absolute_expires_at).getTime() - new Date(s.created_at).getTime()) / 86_400_000;
    expect(idleH).toBeCloseTo(12, 5);
    expect(absD).toBeCloseTo(7, 5);
  });

  test("last_seen_at is not written on every request, only after 5 minutes", async () => {
    const before = await session();
    await me();
    await me();
    const after = await session();
    expect(after.last_seen_at).toEqual(before.last_seen_at);
    expect(after.idle_expires_at).toEqual(before.idle_expires_at);

    await admin.query(
      "UPDATE sessions SET last_seen_at = now() - interval '6 minutes', idle_expires_at = now() + interval '1 hour'",
    );
    const stale = await session();
    expect((await me()).status).toBe(200);
    const touched = await session();
    expect(new Date(touched.last_seen_at).getTime()).toBeGreaterThan(new Date(stale.last_seen_at).getTime());
    const idleLeftH = (new Date(touched.idle_expires_at).getTime() - Date.now()) / 3_600_000;
    expect(idleLeftH).toBeGreaterThan(11.9);
  });

  test("sliding never moves the idle expiry past the absolute expiry", async () => {
    await admin.query(
      "UPDATE sessions SET last_seen_at = now() - interval '6 minutes', absolute_expires_at = now() + interval '2 hours'",
    );
    expect((await me()).status).toBe(200);
    const s = await session();
    expect(new Date(s.idle_expires_at).getTime()).toBe(new Date(s.absolute_expires_at).getTime());
  });
});

describe("POST /api/v1/auth/logout", () => {
  test("ends the session, clears the cookie, writes an audit row; the old cookie → 401", async () => {
    const res = await call("POST", "/api/v1/auth/logout", { cookie: token });
    expect(res.status).toBe(204);
    const cleared = setCookieHeader(res);
    expect(cleared).toMatch(/Max-Age=0/);
    expect(cleared).toContain("HttpOnly");

    const s = await session();
    expect(s.revoked_at).not.toBeNull();
    expect(s.revoke_reason).toBe("logout");
    const { rows } = await admin.query("SELECT action FROM audit_logs WHERE action = 'auth.logout'");
    expect(rows).toHaveLength(1);

    await expectUnauthenticated(await me());
  });

  test("ends only this session; another device stays signed in", async () => {
    const other = await signedIn(DEMO_OWNER, { ip: "198.51.100.7" });
    expect((await call("POST", "/api/v1/auth/logout", { cookie: token })).status).toBe(204);
    expect((await call("GET", "/api/v1/me", { cookie: other })).status).toBe(200);
  });

  test("without a session → 401", async () => {
    await expectUnauthenticated(await call("POST", "/api/v1/auth/logout"));
  });

  test("without X-C72-Client: 1 → 403, and the session lives on", async () => {
    const res = await call("POST", "/api/v1/auth/logout", { cookie: token, client: false });
    expect(res.status).toBe(403);
    expect((await me()).status).toBe(200);
  });
});
