import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test";
import type { Client } from "pg";
import { env } from "../src/config/env";
import { processAuthEmail } from "../src/modules/auth/auth-email.worker";
import { sendEmail, sendViaMailpit, sendViaResend } from "../src/modules/email/email.service";
import { call, DEMO_OWNER, freshSeed } from "./helpers/auth";
import { clearAuthEmailJobs, queuedAuthEmails, recordingSender } from "./helpers/auth-email";
import { captureLogs } from "./helpers/capture-logs";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

let admin: Client;

/** Asks for a reset through the API and returns the job the route queued (not yet run). */
async function queuedResetJob() {
  expect((await call("POST", "/api/v1/auth/forgot-password", { body: { email: DEMO_OWNER } })).status).toBe(202);
  const job = (await queuedAuthEmails()).find((j) => j.data.kind === "reset");
  if (!job) throw new Error("no reset job queued");
  return job.data;
}

async function sentAt(): Promise<Date | null> {
  const { rows } = await admin.query("SELECT sent_at FROM password_resets");
  return rows[0]?.sent_at ?? null;
}

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await freshSeed(admin);
  await clearAuthEmailJobs();
});

afterEach(async () => {
  await clearAuthEmailJobs();
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("auth-email worker", () => {
  test("sends the reset email once: running the same job twice sends one email", async () => {
    const job = await queuedResetJob();
    const { send, sent } = recordingSender();

    expect(await processAuthEmail(job, send)).toBe("sent");
    expect(await processAuthEmail(job, send)).toBe("skipped");
    expect(sent).toHaveLength(1);
    expect(await sentAt()).not.toBeNull();

    const email = sent[0];
    expect(email?.to).toBe(DEMO_OWNER);
    expect(email?.idempotencyKey).toBe(`auth-${job.kind === "reset" ? job.tokenId : ""}`);
    expect(email?.text).toContain(`${env.PUBLIC_APP_URL}/reset-password?token=`);
    expect(email?.html).toContain("/reset-password?token=");
    expect(email?.subject).not.toContain("token");
    expect(email?.subject).not.toContain("@");
  });

  test("a used or an expired token sends nothing", async () => {
    const job = await queuedResetJob();
    const { send, sent } = recordingSender();

    await admin.query("UPDATE password_resets SET expires_at = now() - interval '1 minute'");
    expect(await processAuthEmail(job, send)).toBe("skipped");
    await admin.query("UPDATE password_resets SET expires_at = now() + interval '10 minutes', used_at = now()");
    expect(await processAuthEmail(job, send)).toBe("skipped");
    expect(sent).toEqual([]);
  });

  test("a user deactivated after the email was queued gets nothing", async () => {
    const job = await queuedResetJob();
    await admin.query("UPDATE users SET status = 'disabled' WHERE email = $1", [DEMO_OWNER]);
    const { send, sent } = recordingSender();
    expect(await processAuthEmail(job, send)).toBe("skipped");
    expect(sent).toEqual([]);
  });

  test("a failed send throws (BullMQ retries) and leaves the token unsent, so the retry sends it", async () => {
    const job = await queuedResetJob();
    const failing = async () => {
      throw new Error("Email provider answered 503");
    };
    await expect(processAuthEmail(job, failing)).rejects.toThrow("503");
    expect(await sentAt()).toBeNull();

    const { send, sent } = recordingSender();
    expect(await processAuthEmail(job, send)).toBe("sent");
    expect(sent).toHaveLength(1);
  });

  test("the verify email goes out for an unverified user, and not once they are verified", async () => {
    await call("POST", "/api/v1/auth/register", {
      body: { name: "Ravi", email: "ravi@newbiz.test", password: "a quiet harbour at dawn", businessName: "Ravi Co" },
    });
    const job = (await queuedAuthEmails())[0]?.data;
    if (job?.kind !== "verify") throw new Error("no verify job");
    const { send, sent } = recordingSender();

    await admin.query("UPDATE users SET email_verified_at = now() WHERE email = 'ravi@newbiz.test'");
    expect(await processAuthEmail(job, send)).toBe("skipped");
    await admin.query("UPDATE users SET email_verified_at = NULL WHERE email = 'ravi@newbiz.test'");
    expect(await processAuthEmail(job, send)).toBe("sent");
    expect(sent[0]?.text).toContain("/verify-email?token=");
    expect(sent[0]?.subject).toBe("Confirm your email address");
  });

  test("notices: 'someone tried to sign up' and 'password changed' (only once the reset was used)", async () => {
    const { rows } = await admin.query("SELECT id FROM users WHERE email = $1", [DEMO_OWNER]);
    const { send, sent } = recordingSender();
    expect(await processAuthEmail({ kind: "signup_exists", userId: rows[0].id, noticeId: "n1" }, send)).toBe("sent");
    expect(sent[0]?.template).toBe("signup_exists");

    const job = await queuedResetJob();
    const tokenId = job.kind === "reset" ? job.tokenId : "";
    expect(await processAuthEmail({ kind: "password_changed", tokenId }, send)).toBe("skipped");
    await admin.query("UPDATE password_resets SET used_at = now()");
    expect(await processAuthEmail({ kind: "password_changed", tokenId }, send)).toBe("sent");
    expect(sent.map((e) => e.template)).toEqual(["signup_exists", "password_changed"]);
  });

  test("names are escaped in HTML", async () => {
    await admin.query(`UPDATE users SET name = '<b>Evil</b> & co' WHERE email = $1`, [DEMO_OWNER]);
    const job = await queuedResetJob();
    const { send, sent } = recordingSender();
    await processAuthEmail(job, send);
    expect(sent[0]?.html).toContain("&lt;b&gt;Evil&lt;/b&gt; &amp; co");
    expect(sent[0]?.html).not.toContain("<b>Evil");
  });

  test("logs from a real send hold neither the address, the token nor the link", async () => {
    const job = await queuedResetJob();
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    try {
      const lines = await captureLogs(async () => {
        await processAuthEmail(job, sendEmail);
      });
      const body = JSON.parse(String(fetchSpy.mock.calls[0]?.[1]?.body));
      const all = lines.join("\n");
      expect(all).toContain("Email sent");
      expect(all).not.toContain(DEMO_OWNER);
      expect(all).not.toContain("reset-password?token");
      expect(body.Text).toContain("reset-password?token");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("email providers", () => {
  const email = {
    to: "someone@x.test",
    subject: "Hello",
    text: "Hi",
    html: "<p>Hi</p>",
    idempotencyKey: "auth-123",
    template: "test",
  };

  test("Resend: fixed host, API key, idempotency header, and a non-2xx answer throws", async () => {
    const previous = env.EMAIL_API_KEY;
    env.EMAIL_API_KEY = "re_test_key";
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    try {
      await sendViaResend(email);
      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(String(url)).toBe("https://api.resend.com/emails");
      const headers = init?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer re_test_key");
      expect(headers["Idempotency-Key"]).toBe("auth-123");
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      expect(JSON.parse(String(init?.body))).toEqual({
        from: env.EMAIL_FROM,
        to: ["someone@x.test"],
        subject: "Hello",
        text: "Hi",
        html: "<p>Hi</p>",
      });

      fetchSpy.mockResolvedValue(new Response("someone@x.test is invalid", { status: 422 }));
      const err = await sendViaResend(email).catch((e: Error) => e);
      expect(String(err)).toContain("422");
      expect(String(err)).not.toContain("someone@x.test");
    } finally {
      env.EMAIL_API_KEY = previous;
      fetchSpy.mockRestore();
    }
  });

  test("Mailpit: POST /api/v1/send with Mailpit's field names", async () => {
    const fetchSpy = spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}", { status: 200 }));
    try {
      await sendViaMailpit(email);
      const [url, init] = fetchSpy.mock.calls[0] ?? [];
      expect(String(url)).toBe(new URL("/api/v1/send", env.MAILPIT_URL).toString());
      expect(JSON.parse(String(init?.body))).toEqual({
        From: { Email: "no-reply@mail.click72.com", Name: "Click 72 CRM" },
        To: [{ Email: "someone@x.test" }],
        Subject: "Hello",
        Text: "Hi",
        HTML: "<p>Hi</p>",
      });
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
