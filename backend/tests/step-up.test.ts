import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_MFA_EMAIL, SEED_MFA_SECRET, SEED_TENANT_IDS, seedId } from "../scripts/seed";
import {
  type ApiError,
  call,
  callJson,
  DEMO_OWNER,
  freshSeed,
  login,
  SEED_PASSWORD,
  sessionTokenFrom,
  signedIn,
  totpNow,
} from "./helpers/auth";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

// Step-up (docs/04 §2.5, D-029): role change, deactivate, MFA disable and new recovery codes need a proof
// from the last 5 minutes.

const [demoId] = SEED_TENANT_IDS as [string];
const SALES2 = seedId("8001", "member", 4);
const members = `/api/v1/t/${demoId}/members`;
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

const changeRole = (cookie: string) =>
  callJson<ApiError>("PATCH", `${members}/${SALES2}`, { cookie, body: { roleKey: "manager" } });
const deactivate = (cookie: string) =>
  callJson<ApiError>("POST", `${members}/${SALES2}/deactivate`, { cookie, body: { handoverUserId: null } });

/** POST /me/step-up; returns the response and the rotated cookie. */
async function stepUp(cookie: string, body: unknown) {
  const res = await call("POST", "/api/v1/me/step-up", { cookie, body });
  return { res, cookie: sessionTokenFrom(res) };
}

function expectStepUpRequired(res: { status: number; body: ApiError }) {
  expect(res.status).toBe(401);
  expect(res.body.error.code).toBe("MFA_REQUIRED");
  // The error handler keeps fields on a 401: this is how the frontend tells step-up from the login code screen.
  expect(res.body.error.fields).toEqual([{ path: "stepUp", message: expect.any(String) }]);
}

describe("step-up on member role change and deactivate", () => {
  test("without step-up → 401 MFA_REQUIRED (stepUp); with a password step-up → both pass", async () => {
    const owner = await signedIn(DEMO_OWNER);
    expectStepUpRequired(await changeRole(owner));
    expectStepUpRequired(await deactivate(owner));

    const up = await stepUp(owner, { password: SEED_PASSWORD });
    expect(up.res.status).toBe(200);
    expect(await up.res.json()).toEqual({ recoveryCodesLeft: null });
    const next = up.cookie as string;
    expect(next).not.toBe(owner);
    expect((await callJson("GET", "/api/v1/me", { cookie: owner })).status).toBe(401);

    expect((await changeRole(next)).status).toBe(200);
    // Back to salesperson so deactivate is about the same member as before.
    await callJson("PATCH", `${members}/${SALES2}`, { cookie: next, body: { roleKey: "salesperson" } });
    await admin.query("UPDATE leads SET assigned_user_id = NULL WHERE assigned_user_id = $1", [SALES2]);
    expect((await deactivate(next)).status).toBe(200);
  });

  test("a step-up older than 5 minutes no longer counts", async () => {
    const owner = await signedIn(DEMO_OWNER);
    const next = (await stepUp(owner, { password: SEED_PASSWORD })).cookie as string;
    expect((await changeRole(next)).status).toBe(200);
    await admin.query("UPDATE sessions SET step_up_at = step_up_at - interval '6 minutes'");
    expectStepUpRequired(await changeRole(next));
  });

  test("a wrong password is refused (422) and counted; the wrong kind of proof → 422", async () => {
    const owner = await signedIn(DEMO_OWNER);
    const wrong = await callJson<ApiError>("POST", "/api/v1/me/step-up", {
      cookie: owner,
      body: { password: "not-the-password" },
    });
    expect(wrong.status).toBe(422);
    const { rows } = await admin.query("SELECT failed_login_count FROM users WHERE email = $1", [DEMO_OWNER]);
    expect(rows[0].failed_login_count).toBe(1);
    // No MFA: a code is the wrong kind of proof.
    expect((await callJson("POST", "/api/v1/me/step-up", { cookie: owner, body: { code: "123456" } })).status).toBe(
      422,
    );
    expectStepUpRequired(await changeRole(owner));
  });
});

describe("step-up for users with two-step login", () => {
  async function mfaSession(): Promise<string> {
    const pending = (await login(SEED_MFA_EMAIL)).token as string;
    const res = await call("POST", "/api/v1/auth/mfa", { cookie: pending, body: { code: totpNow(SEED_MFA_SECRET) } });
    expect(res.status).toBe(200);
    // The login code used this step; let the step-up code below be the same one.
    await admin.query("UPDATE users SET mfa_last_step = NULL WHERE email = $1", [SEED_MFA_EMAIL]);
    return sessionTokenFrom(res) as string;
  }

  test("a code works, a password does not", async () => {
    const cookie = await mfaSession();
    expect((await callJson("POST", "/api/v1/me/step-up", { cookie, body: { password: SEED_PASSWORD } })).status).toBe(
      422,
    );
    const up = await stepUp(cookie, { code: totpNow(SEED_MFA_SECRET) });
    expect(up.res.status).toBe(200);
    const { rows } = await admin.query(
      "SELECT step_up_at FROM sessions WHERE revoked_at IS NULL AND step_up_at IS NOT NULL",
    );
    expect(rows).toHaveLength(1);
  });

  test("a recovery code works for step-up (lost phone), is used up, and then MFA can be turned off", async () => {
    let cookie = await mfaSession();
    await admin.query("UPDATE users SET mfa_last_step = NULL WHERE email = $1", [SEED_MFA_EMAIL]);
    // The seed user has no recovery codes: make a set (needs step-up, done with a code here).
    cookie = (await stepUp(cookie, { code: totpNow(SEED_MFA_SECRET) })).cookie as string;
    const made = await callJson<{ recoveryCodes: string[] }>("POST", "/api/v1/me/mfa/recovery-codes", { cookie });
    const code = made.body.recoveryCodes[0] as string;
    await admin.query("UPDATE sessions SET step_up_at = NULL");

    const up = await stepUp(cookie, { recoveryCode: code });
    expect(up.res.status).toBe(200);
    expect(await up.res.json()).toEqual({ recoveryCodesLeft: 9 });
    cookie = up.cookie as string;
    // Used up: the same code can't step up again.
    expect((await callJson("POST", "/api/v1/me/step-up", { cookie, body: { recoveryCode: code } })).status).toBe(422);
    expect((await callJson("POST", "/api/v1/me/mfa/disable", { cookie })).status).toBe(204);
  });
});
