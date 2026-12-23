import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { BAD_LINK_MESSAGE, RESPONSE_FLOOR_MS } from "../src/modules/auth/account.service";
import { type ApiError, call, callJson, DEMO_OWNER, freshSeed } from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails, queuedToken } from "./helpers/auth-email";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

let admin: Client;
const EMAIL = "ravi@newbiz.test";

async function registerAndGetToken(): Promise<string> {
  const res = await call("POST", "/api/v1/auth/register", {
    body: { name: "Ravi", email: EMAIL, password: "a quiet harbour at dawn", businessName: "Ravi Traders" },
  });
  expect(res.status).toBe(202);
  const { token } = await queuedToken("verify");
  await clearAuthEmailJobs();
  return token;
}

const verify = (token: string) => callJson<ApiError>("POST", "/api/v1/auth/verify-email", { body: { token } });

async function expectBadLink(res: { status: number; body: ApiError }) {
  expect(res.status).toBe(422);
  expect(res.body.error.code).toBe("VALIDATION_FAILED");
  expect(res.body.error.message).toBe(BAD_LINK_MESSAGE);
  expect(res.body.error.fields).toEqual([{ path: "token", message: BAD_LINK_MESSAGE }]);
}

async function verifiedAt(email: string): Promise<Date | null> {
  const { rows } = await admin.query("SELECT email_verified_at FROM users WHERE email = $1", [email]);
  return rows[0]?.email_verified_at ?? null;
}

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

describe("POST /api/v1/auth/verify-email", () => {
  test("works once: marks the email verified and audits it; a second use gives the bad-link error", async () => {
    const token = await registerAndGetToken();
    expect((await verify(token)).status).toBe(204);
    expect(await verifiedAt(EMAIL)).not.toBeNull();
    const { rows } = await admin.query("SELECT action FROM audit_logs WHERE action = 'auth.email_verified'");
    expect(rows).toHaveLength(1);

    await expectBadLink(await verify(token));
  });

  test("a random token, an expired token and a used token all give the same answer", async () => {
    const token = await registerAndGetToken();
    await admin.query("UPDATE email_verifications SET expires_at = now() - interval '1 minute'");
    const expired = await verify(token);
    await expectBadLink(expired);
    expect(await verifiedAt(EMAIL)).toBeNull();

    const random = await verify("x".repeat(43));
    await expectBadLink(random);
    expect({ ...random.body.error, requestId: "" }).toEqual({ ...expired.body.error, requestId: "" });
  });

  test("a valid token of a user who is no longer active gives the same answer", async () => {
    const token = await registerAndGetToken();
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [EMAIL]);
    await expectBadLink(await verify(token));
    expect(await verifiedAt(EMAIL)).toBeNull();
  });
});

describe("POST /api/v1/auth/resend-verification", () => {
  const resend = (email: string) => callJson("POST", "/api/v1/auth/resend-verification", { body: { email } });

  test("the same reply for unknown, verified and unverified emails; only the unverified one gets an email", async () => {
    const oldToken = await registerAndGetToken();

    const unknown = await resend("nobody@x.test");
    const verified = await resend(DEMO_OWNER); // seeded users are verified
    expect(await queuedAuthEmails()).toEqual([]);
    const unverified = await resend(EMAIL);
    for (const r of [unknown, verified, unverified]) {
      expect(r.status).toBe(202);
      expect(r.text).toBe(unknown.text);
    }

    const { token: newToken } = await queuedToken("verify");
    // The older link stopped working; the new one works.
    await expectBadLink(await verify(oldToken));
    expect((await verify(newToken)).status).toBe(204);
  });

  test("known and unknown emails both take at least the response floor", async () => {
    await registerAndGetToken();
    for (const email of [EMAIL, "nobody@x.test"]) {
      const start = performance.now();
      expect((await resend(email)).status).toBe(202);
      expect(performance.now() - start).toBeGreaterThanOrEqual(RESPONSE_FLOOR_MS);
    }
  });

  test("more than 3 per email in an hour → 429 with Retry-After", async () => {
    for (let i = 0; i < 3; i++) expect((await resend("nobody@x.test")).status).toBe(202);
    const res = await call("POST", "/api/v1/auth/resend-verification", { body: { email: "nobody@x.test" } });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
  });
});
