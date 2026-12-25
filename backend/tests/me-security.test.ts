import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import {
  type ApiError,
  call,
  callJson,
  DEMO_MANAGER,
  DEMO_OWNER,
  freshSeed,
  login,
  SEED_PASSWORD,
  sessionTokenFrom,
  signedIn,
} from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails } from "./helpers/auth-email";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Password change, sessions and name (step 1.5, D-029).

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

interface SessionItem {
  id: string;
  ip: string | null;
  current: boolean;
  userAgent: string | null;
}

describe("PATCH /me", () => {
  test("changes the name only", async () => {
    const cookie = await signedIn(DEMO_OWNER);
    const res = await callJson<{ user: { name: string } }>("PATCH", "/api/v1/me", {
      cookie,
      body: { name: "  New Name " },
    });
    expect(res.status).toBe(200);
    expect(res.body.user.name).toBe("New Name");
    expect((await callJson("PATCH", "/api/v1/me", { cookie, body: { email: "x@y.z" } })).status).toBe(422);
    expect((await callJson("PATCH", "/api/v1/me", { cookie, body: { name: "" } })).status).toBe(422);
  });
});

describe("POST /me/password", () => {
  const NEW = "a brand new passphrase";

  test("wrong current password → 422, counted; a weak new one → 422", async () => {
    const cookie = await signedIn(DEMO_OWNER);
    const wrong = await callJson<ApiError>("POST", "/api/v1/me/password", {
      cookie,
      body: { currentPassword: "not-the-password", newPassword: NEW },
    });
    expect(wrong.status).toBe(422);
    expect(wrong.body.error.fields?.[0]?.path).toBe("currentPassword");
    const { rows } = await admin.query("SELECT failed_login_count FROM users WHERE email = $1", [DEMO_OWNER]);
    expect(rows[0].failed_login_count).toBe(1);

    const weak = await callJson<ApiError>("POST", "/api/v1/me/password", {
      cookie,
      body: { currentPassword: SEED_PASSWORD, newPassword: "short" },
    });
    expect(weak.status).toBe(422);
    expect(weak.body.error.fields?.[0]?.path).toBe("newPassword");
  });

  test("success: other sessions end, this one rotates and stays signed in, email queued, new password works", async () => {
    const other = await signedIn(DEMO_OWNER, { ip: "198.51.100.5" });
    const cookie = await signedIn(DEMO_OWNER);
    const res = await call("POST", "/api/v1/me/password", {
      cookie,
      body: { currentPassword: SEED_PASSWORD, newPassword: NEW },
    });
    expect(res.status).toBe(204);
    const next = sessionTokenFrom(res) as string;
    expect((await callJson("GET", "/api/v1/me", { cookie })).status).toBe(401);
    expect((await callJson("GET", "/api/v1/me", { cookie: other })).status).toBe(401);
    expect((await callJson("GET", "/api/v1/me", { cookie: next })).status).toBe(200);
    expect((await queuedAuthEmails()).map((j) => j.data)).toEqual([
      expect.objectContaining({ kind: "notice", template: "password_changed" }),
    ]);
    expect((await login(DEMO_OWNER, NEW, { ip: "198.51.100.6" })).res.status).toBe(200);
  });
});

describe("sessions", () => {
  test("list: live sessions only, this one marked current, coarse IP", async () => {
    const old = await signedIn(DEMO_OWNER, { ip: "198.51.100.77", headers: { "User-Agent": "Old Phone" } });
    await callJson("POST", "/api/v1/auth/logout", { cookie: old });
    await signedIn(DEMO_OWNER, { ip: "198.51.100.88", headers: { "User-Agent": "Laptop" } });
    const cookie = await signedIn(DEMO_OWNER, { ip: "203.0.113.10" });

    const res = await callJson<{ items: SessionItem[]; nextCursor: null }>("GET", "/api/v1/me/sessions", { cookie });
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(2);
    expect(res.body.items.filter((s) => s.current)).toHaveLength(1);
    expect(res.body.items.map((s) => s.ip).sort()).toEqual(["198.51.100.x", "203.0.113.x"]);
    expect(res.text).not.toContain("198.51.100.88");
    expect(res.body.nextCursor).toBeNull();
  });

  test("end one: own → 204 and it stops working; someone else's id → 404", async () => {
    const other = await signedIn(DEMO_OWNER, { ip: "198.51.100.5" });
    const cookie = await signedIn(DEMO_OWNER);
    const list = await callJson<{ items: SessionItem[] }>("GET", "/api/v1/me/sessions", { cookie });
    const otherId = list.body.items.find((s) => !s.current)?.id as string;

    expect((await callJson("DELETE", `/api/v1/me/sessions/${otherId}`, { cookie })).status).toBe(204);
    expect((await callJson("GET", "/api/v1/me", { cookie: other })).status).toBe(401);
    expect((await callJson("DELETE", `/api/v1/me/sessions/${otherId}`, { cookie })).status).toBe(404);

    const manager = await signedIn(DEMO_MANAGER);
    const managerId = (await callJson<{ items: SessionItem[] }>("GET", "/api/v1/me/sessions", { cookie: manager })).body
      .items[0]?.id as string;
    expect((await callJson("DELETE", `/api/v1/me/sessions/${managerId}`, { cookie })).status).toBe(404);
    expect((await callJson("GET", "/api/v1/me", { cookie: manager })).status).toBe(200);
  });

  test("ending this browser's own session clears the cookie", async () => {
    const cookie = await signedIn(DEMO_OWNER);
    const id = (await callJson<{ items: SessionItem[] }>("GET", "/api/v1/me/sessions", { cookie })).body.items[0]
      ?.id as string;
    const res = await call("DELETE", `/api/v1/me/sessions/${id}`, { cookie });
    expect(res.status).toBe(204);
    expect(sessionTokenFrom(res)).toBeNull();
    expect((await callJson("GET", "/api/v1/me", { cookie })).status).toBe(401);
  });

  test("sign out others keeps this one", async () => {
    const a = await signedIn(DEMO_OWNER, { ip: "198.51.100.5" });
    const b = await signedIn(DEMO_OWNER, { ip: "198.51.100.6" });
    const cookie = await signedIn(DEMO_OWNER);
    const res = await callJson<{ signedOut: number }>("POST", "/api/v1/me/sessions/sign-out-others", { cookie });
    expect(res.body).toEqual({ signedOut: 2 });
    for (const gone of [a, b]) expect((await callJson("GET", "/api/v1/me", { cookie: gone })).status).toBe(401);
    expect((await callJson("GET", "/api/v1/me", { cookie })).status).toBe(200);
    const { rows } = await admin.query("SELECT action FROM audit_logs WHERE action = 'auth.sessions_signed_out'");
    expect(rows).toHaveLength(1);
  });
});
