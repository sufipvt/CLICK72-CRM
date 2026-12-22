import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { getSessionCookieName } from "../src/lib/cookies";
import { call, DEMO_OWNER, freshSeed, login, SEED_PASSWORD } from "./helpers/auth";
import { captureLogs } from "./helpers/capture-logs";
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
