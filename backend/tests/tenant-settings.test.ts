import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { TENANT_SETTINGS_DEFAULTS } from "@click72/shared";
import type { Client } from "pg";
import { SEED_TENANT_IDS } from "../scripts/seed";
import type { TenantProfile } from "../src/modules/tenant/tenant.schemas";
import { type ApiError, callJson, DEMO_MANAGER, DEMO_OWNER, DEMO_SALES, freshSeed, signedIn } from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

const [demoId] = SEED_TENANT_IDS as [string];
const url = `/api/v1/t/${demoId}`;
let admin: Client;
let owner: string;

const patch = (body: unknown, cookie = owner) => callJson<TenantProfile & ApiError>("PATCH", url, { cookie, body });
const stored = async () =>
  (await admin.query("SELECT timezone, default_country, settings FROM tenants WHERE id = $1", [demoId])).rows[0];

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  owner = await signedIn(DEMO_OWNER);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("GET /api/v1/t/{tenantId}", () => {
  test("any member sees the profile, with default settings filled in", async () => {
    const res = await callJson<TenantProfile>("GET", url, { cookie: await signedIn(DEMO_SALES) });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: demoId,
      name: "Demo Business",
      businessEmail: null,
      businessPhone: null,
      timezone: "Asia/Kolkata",
      defaultCountry: "IN",
      address: null,
      status: "trial",
      settings: TENANT_SETTINGS_DEFAULTS,
    });
  });
});

describe("PATCH /api/v1/t/{tenantId}", () => {
  test("salesperson and manager get 403", async () => {
    for (const email of [DEMO_SALES, DEMO_MANAGER]) {
      const res = await patch({ name: "Nope" }, await signedIn(email));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe("FORBIDDEN");
    }
  });

  test("owner gets 200 and one tenant.updated audit row with field names, not values", async () => {
    const res = await patch({
      name: "Demo Traders",
      businessEmail: "hello@demo.example",
      businessPhone: "+91 98765 43210",
    });
    expect(res.status).toBe(200);
    expect(res.body.name).toBe("Demo Traders");
    expect(res.body.businessEmail).toBe("hello@demo.example");

    const { rows } = await admin.query(
      "SELECT action, entity_id, actor_user_id IS NOT NULL AS has_actor, metadata FROM audit_logs WHERE tenant_id = $1",
      [demoId],
    );
    expect(rows).toEqual([
      {
        action: "tenant.updated",
        entity_id: demoId,
        has_actor: true,
        metadata: { changed: ["name", "businessEmail", "businessPhone"] },
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain("hello@demo.example");
  });

  test("settings merge key by key: other stored keys survive", async () => {
    // mfaRequired is enforced since step 1.5: give the owner two-step login (and this session its code step).
    await admin.query("UPDATE users SET mfa_enabled_at = now() WHERE email = $1", [DEMO_OWNER]);
    await admin.query(
      "UPDATE sessions SET mfa_verified_at = now() WHERE user_id = (SELECT id FROM users WHERE email = $1)",
      [DEMO_OWNER],
    );
    await admin.query(`UPDATE tenants SET settings = '{"mfaRequired": true, "futureKey": 1}' WHERE id = $1`, [demoId]);
    const res = await patch({ settings: { reminderDefaultMin: 30 } });
    expect(res.status).toBe(200);
    expect(res.body.settings).toEqual({ ...TENANT_SETTINGS_DEFAULTS, mfaRequired: true, reminderDefaultMin: 30 });
    expect((await stored()).settings).toEqual({ mfaRequired: true, futureKey: 1, reminderDefaultMin: 30 });
  });

  test("unknown keys are rejected, at the top and inside settings", async () => {
    for (const body of [{ status: "active" }, { tenantId: demoId }, { settings: { wings: true } }]) {
      const res = await patch(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("VALIDATION_FAILED");
    }
  });

  test("timezone: any zone Intl knows; Asia/Calcutta is stored as Asia/Kolkata; Mars/Base is rejected", async () => {
    await patch({ timezone: "Europe/London" });
    for (const tz of ["Asia/Kolkata", "Asia/Calcutta"]) {
      await patch({ timezone: "Europe/London" });
      const res = await patch({ timezone: tz });
      expect(res.status).toBe(200);
      expect(res.body.timezone).toBe("Asia/Kolkata");
      expect((await stored()).timezone).toBe("Asia/Kolkata");
    }
    const bad = await patch({ timezone: "Mars/Base" });
    expect(bad.status).toBe(422);
    expect(bad.body.error.fields?.[0]?.path).toBe("timezone");
  });

  test("timezone: UTC is allowed; offsets are rejected with the same message", async () => {
    expect((await patch({ timezone: "UTC" })).body.timezone).toBe("UTC");
    const expected = (await patch({ timezone: "Mars/Base" })).body.error.fields;
    for (const tz of ["+05:30", "GMT+5", "Etc/GMT-5"]) {
      const res = await patch({ timezone: tz });
      expect(res.status).toBe(422);
      expect(res.body.error.fields).toEqual(expected);
    }
    expect((await stored()).timezone).toBe("UTC");
  });

  test("country: IN and AE pass; ZZ and lowercase are rejected", async () => {
    for (const code of ["AE", "IN"]) {
      const res = await patch({ defaultCountry: code });
      expect(res.status).toBe(200);
      expect((await stored()).default_country).toBe(code);
    }
    for (const code of ["ZZ", "EU", "QQ", "in", "IND"])
      expect((await patch({ defaultCountry: code })).status).toBe(422);
  });

  test("address can be set and cleared", async () => {
    expect((await patch({ address: { line1: "12 MG Road", city: "Pune" } })).body.address).toEqual({
      line1: "12 MG Road",
      city: "Pune",
    });
    expect((await patch({ address: null })).body.address).toBeNull();
  });

  test("an empty body changes nothing and writes no audit row", async () => {
    expect((await patch({})).status).toBe(200);
    expect((await admin.query("SELECT 1 FROM audit_logs WHERE tenant_id = $1", [demoId])).rowCount).toBe(0);
  });
});
