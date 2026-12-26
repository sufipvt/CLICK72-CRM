import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { SEED_MFA_EMAIL, SEED_MFA_SECRET, SEED_STAFF_EMAIL, SEED_STAFF_MFA_SECRET } from "../scripts/seed";
import { getSessionCookieName } from "../src/lib/cookies";
import { call, callJson, DEMO_OWNER, freshSeed, login, SEED_PASSWORD, sessionTokenFrom, totpNow } from "./helpers/auth";
import { captureLogs } from "./helpers/capture-logs";
import { staffCall, staffLogin, staffTokenFrom } from "./helpers/platform";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

let admin: Client;

beforeAll(async () => {
  admin = await connectAdminClient();
  await freshSeed(admin);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("logs during sign-in (docs/04 §8)", () => {
  test("hold no password, token, cookie or email", async () => {
    let token = "";
    const lines = await captureLogs(async () => {
      await login(DEMO_OWNER, "a-wrong-password-123");
      await login("nobody@demo.click72.test", "a-wrong-password-123");
      const ok = await login(DEMO_OWNER);
      token = ok.token as string;
      await call("GET", "/api/v1/me", { cookie: token });
      await call("POST", "/api/v1/auth/logout", { cookie: token });
    });

    // The capture works: every request was logged.
    expect(lines.filter((l) => l.includes('"HTTP request"')).length).toBe(5);
    const all = lines.join("\n");
    expect(token.length).toBeGreaterThan(20);
    for (const secret of [
      token,
      SEED_PASSWORD,
      "a-wrong-password-123",
      DEMO_OWNER,
      "nobody@demo.click72.test",
      "demo.click72.test",
      getSessionCookieName(),
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});

describe("logs during two-step login, step-up and password change (step 1.5)", () => {
  test("hold no secret, code, recovery code or password", async () => {
    const seen: string[] = [];
    const lines = await captureLogs(async () => {
      // The seed MFA user: a wrong code, then the right one.
      const pending = (await login(SEED_MFA_EMAIL)).token as string;
      await call("POST", "/api/v1/auth/mfa", { cookie: pending, body: { code: "000000" } });
      const code = totpNow(SEED_MFA_SECRET);
      // 6 digits could appear inside a timestamp by chance; as a JSON value it can't.
      seen.push(`"${code}"`);
      const ok = await call("POST", "/api/v1/auth/mfa", { cookie: pending, body: { code } });
      const mfaCookie = sessionTokenFrom(ok) as string;

      // The owner: setup (wrong password, then right), enable, step-up with a recovery code, new codes, password change.
      let cookie = (await login(DEMO_OWNER)).token as string;
      await call("POST", "/api/v1/me/mfa/setup", { cookie, body: { password: "a-wrong-password-123" } });
      const setup = await callJson<{ secret: string }>("POST", "/api/v1/me/mfa/setup", {
        cookie,
        body: { password: SEED_PASSWORD },
      });
      seen.push(setup.body.secret);
      const enable = await call("POST", "/api/v1/me/mfa/enable", {
        cookie,
        body: { code: totpNow(setup.body.secret) },
      });
      const codes = ((await enable.clone().json()) as { recoveryCodes: string[] }).recoveryCodes;
      seen.push(...codes);
      cookie = sessionTokenFrom(enable) as string;
      const up = await call("POST", "/api/v1/me/step-up", { cookie, body: { recoveryCode: codes[0] } });
      cookie = sessionTokenFrom(up) as string;
      const fresh = await callJson<{ recoveryCodes: string[] }>("POST", "/api/v1/me/mfa/recovery-codes", { cookie });
      seen.push(...fresh.body.recoveryCodes);
      const changed = await call("POST", "/api/v1/me/password", {
        cookie,
        body: { currentPassword: SEED_PASSWORD, newPassword: "another long passphrase" },
      });
      seen.push(pending, mfaCookie, cookie, sessionTokenFrom(changed) as string);
    });

    expect(lines.filter((l) => l.includes('"HTTP request"')).length).toBeGreaterThanOrEqual(10);
    const all = lines.join("\n");
    expect(seen.length).toBeGreaterThan(20);
    for (const secret of [...seen, SEED_MFA_SECRET, SEED_PASSWORD, "a-wrong-password-123", "another long passphrase"]) {
      expect(all).not.toContain(secret);
    }
  });
});

describe("logs during staff sign-in (step 1.6)", () => {
  test("hold no password, code, token, cookie or email", async () => {
    const seen: string[] = [];
    const lines = await captureLogs(async () => {
      await staffLogin(SEED_STAFF_EMAIL, "a-wrong-password-123");
      await staffLogin("nobody@click72.test", "a-wrong-password-123");
      const pending = (await staffLogin()).token as string;
      await staffCall("POST", "/auth/mfa", { cookie: pending, body: { code: "000000" } });
      const code = totpNow(SEED_STAFF_MFA_SECRET);
      const ok = await staffCall("POST", "/auth/mfa", { cookie: pending, body: { code } });
      const token = staffTokenFrom(ok) as string;
      expect((await staffCall("GET", "/me", { cookie: token })).status).toBe(200);
      await staffCall("POST", "/auth/logout", { cookie: token });
      seen.push(pending, token, `"${code}"`);
    });

    expect(lines.filter((l) => l.includes('"HTTP request"')).length).toBe(7);
    const all = lines.join("\n");
    for (const secret of [
      ...seen,
      SEED_PASSWORD,
      "a-wrong-password-123",
      "click72.test",
      SEED_STAFF_MFA_SECRET,
      getSessionCookieName("admin"),
    ]) {
      expect(all).not.toContain(secret);
    }
  });
});
