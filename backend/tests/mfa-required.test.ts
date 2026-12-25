import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_MFA_EMAIL, SEED_MFA_SECRET, SEED_TENANT_IDS } from "../scripts/seed";
import {
  type ApiError,
  call,
  callJson,
  DEMO_OWNER,
  DEMO_SALES,
  freshSeed,
  login,
  SEED_PASSWORD,
  sessionTokenFrom,
  signedIn,
  totpNow,
} from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// A business that requires two-step login (tenant setting mfaRequired, D-029).

const [demoId, secondId] = SEED_TENANT_IDS as [string, string];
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

const requireMfa = (tenantId: string) =>
  admin.query(`UPDATE tenants SET settings = '{"mfaRequired": true}' WHERE id = $1`, [tenantId]);

describe("mfaRequired", () => {
  test("a member without MFA gets 403 MFA_SETUP_REQUIRED there, but /me and MFA setup still work", async () => {
    await requireMfa(demoId);
    const sales = await signedIn(DEMO_SALES);
    const res = await callJson<ApiError>("GET", `/api/v1/t/${demoId}`, { cookie: sales });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe("MFA_SETUP_REQUIRED");
    expect((await callJson("GET", "/api/v1/me", { cookie: sales })).status).toBe(200);
    expect(
      (await callJson("POST", "/api/v1/me/mfa/setup", { cookie: sales, body: { password: SEED_PASSWORD } })).status,
    ).toBe(200);
    // Not a member: still the plain 404, nothing about the setting leaks.
    const outsider = await signedIn("owner@second.click72.test");
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie: outsider })).status).toBe(404);
  });

  test("a member with MFA gets in", async () => {
    await requireMfa(demoId);
    const pending = (await login(SEED_MFA_EMAIL)).token as string;
    const res = await call("POST", "/api/v1/auth/mfa", { cookie: pending, body: { code: totpNow(SEED_MFA_SECRET) } });
    const cookie = sessionTokenFrom(res) as string;
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie })).status).toBe(200);
  });

  test("an owner without MFA can't turn the setting on (422); other settings still save", async () => {
    const owner = await signedIn(DEMO_OWNER);
    const url = `/api/v1/t/${demoId}`;
    const res = await callJson<ApiError>("PATCH", url, { cookie: owner, body: { settings: { mfaRequired: true } } });
    expect(res.status).toBe(422);
    expect(res.body.error.fields?.[0]?.path).toBe("settings.mfaRequired");
    const { rows } = await admin.query("SELECT settings FROM tenants WHERE id = $1", [demoId]);
    expect(rows[0].settings.mfaRequired).toBeUndefined();
    expect((await callJson("PATCH", url, { cookie: owner, body: { settings: { mfaRequired: false } } })).status).toBe(
      200,
    );
  });

  test("another business is not affected", async () => {
    await requireMfa(secondId);
    const sales = await signedIn(DEMO_SALES);
    expect((await callJson("GET", `/api/v1/t/${demoId}`, { cookie: sales })).status).toBe(200);
  });
});
