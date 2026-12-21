import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { resolve } from "node:path";
import type { Client } from "pg";
import { bootstrapPlatformAdmin } from "../scripts/bootstrap-platform-admin";
import { PromptCancelled, type PromptInput, readPassword } from "../scripts/lib/read-password";
import { decryptSecret } from "../src/lib/crypto";
import { base32Encode } from "../src/lib/totp";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

const PASSWORD = "correct-horse-battery";
const FIRST = { email: "first@staff.click72.test", name: "First Admin", password: PASSWORD };
const SECOND = { email: "second@staff.click72.test", name: "Second Admin", password: PASSWORD };

let admin: Client;

async function counts() {
  const { rows } = await admin.query(
    "SELECT (SELECT count(*)::int FROM platform_admins) AS admins, (SELECT count(*)::int FROM platform_audit_logs) AS audits",
  );
  return rows[0];
}

beforeAll(async () => {
  admin = await connectAdminClient();
});

beforeEach(async () => {
  await resetTestTables(admin);
});

afterAll(async () => {
  await resetTestTables(admin);
  await admin.end();
});

describe("db:bootstrap-admin", () => {
  test("creates a super admin with an argon2id hash, an encrypted MFA secret and an audit row", async () => {
    const { adminId, otpauth } = await bootstrapPlatformAdmin({ ...FIRST, email: "First@Staff.click72.test" });

    const row = (await admin.query("SELECT * FROM platform_admins")).rows[0];
    expect(row).toMatchObject({ id: adminId, email: FIRST.email, role: "superadmin", status: "active" });
    expect(row.password_hash).toStartWith("$argon2id$");
    expect(await Bun.password.verify(PASSWORD, row.password_hash)).toBe(true);

    const secret = new URL(otpauth).searchParams.get("secret") as string;
    expect(secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(row.mfa_secret).not.toContain(secret);
    expect(decryptSecret(row.mfa_secret)).toBe(secret);

    const audits = (await admin.query("SELECT * FROM platform_audit_logs")).rows;
    expect(audits.length).toBe(1);
    expect(audits[0]).toMatchObject({
      platform_admin_id: adminId,
      action: "platform_admin.bootstrap",
      target_id: adminId,
      metadata: { role: "superadmin", additional: false, via: "cli" },
    });
  });

  test("refuses an email that exists, even with --additional", async () => {
    await bootstrapPlatformAdmin(FIRST);
    await expect(bootstrapPlatformAdmin({ ...FIRST, additional: true })).rejects.toThrow("already exists");
    expect(await counts()).toEqual({ admins: 1, audits: 1 });
  });

  test("refuses a second active super admin unless --additional is passed", async () => {
    await bootstrapPlatformAdmin(FIRST);
    await expect(bootstrapPlatformAdmin(SECOND)).rejects.toThrow("--additional");
    expect(await counts()).toEqual({ admins: 1, audits: 1 });

    await bootstrapPlatformAdmin({ ...SECOND, additional: true });
    expect(await counts()).toEqual({ admins: 2, audits: 2 });
  });

  test("refuses weak passwords and a bad email, and writes nothing", async () => {
    await expect(bootstrapPlatformAdmin({ ...FIRST, password: "123456789" })).rejects.toThrow("at least 10");
    await expect(bootstrapPlatformAdmin({ ...FIRST, password: "x".repeat(129) })).rejects.toThrow("at most 128");
    await expect(bootstrapPlatformAdmin({ ...FIRST, password: "my-FIRST-password" })).rejects.toThrow("first part");
    await expect(bootstrapPlatformAdmin({ ...FIRST, email: "nobody" })).rejects.toThrow("valid email");
    expect(await counts()).toEqual({ admins: 0, audits: 0 });
  });

  test("without a terminal, the command takes the password from BOOTSTRAP_ADMIN_PASSWORD only", async () => {
    const run = (password: string) => {
      const proc = Bun.spawnSync(
        ["bun", "run", "scripts/bootstrap-platform-admin.ts", "--email", FIRST.email, "--name", FIRST.name],
        { cwd: resolve(import.meta.dir, ".."), env: { ...process.env, BOOTSTRAP_ADMIN_PASSWORD: password } },
      );
      return { exitCode: proc.exitCode, output: `${proc.stdout}${proc.stderr}` };
    };

    const refused = run("");
    expect(refused.exitCode).toBe(1);
    expect(refused.output).toContain("db:bootstrap-admin failed: No terminal to ask for the password.");
    expect(await counts()).toEqual({ admins: 0, audits: 0 });

    const created = run(PASSWORD);
    expect(created.exitCode).toBe(0);
    expect(created.output.match(/otpauth:\/\/totp\//g)?.length).toBe(1);
    expect(created.output).not.toContain(PASSWORD);
    expect(await counts()).toEqual({ admins: 1, audits: 1 });
  });
});

describe("hidden password prompt", () => {
  function fakeTerminal() {
    const events = new EventEmitter();
    const rawModes: boolean[] = [];
    let shown = "";
    const input = Object.assign(events, {
      setRawMode: (raw: boolean) => rawModes.push(raw),
      setEncoding: () => {},
      resume: () => {},
      pause: () => {},
    }) as unknown as PromptInput;
    const output = {
      write: (text: string) => {
        shown += text;
      },
    };
    return { input, output, rawModes, type: (chunk: string) => events.emit("data", chunk), shown: () => shown };
  }

  test("returns what was typed, handles Backspace, and shows only the label", async () => {
    const t = fakeTerminal();
    const result = readPassword("Password: ", t.input, t.output);
    for (const key of ["s", "e", "x", "\b", "c", "\u001b[D", "r", "é", "\u007f", "\r"]) t.type(key);
    expect(await result).toBe("secr");
    expect(t.shown()).toBe("Password: \n");
    expect(t.rawModes).toEqual([true, false]);
  });

  test("Ctrl+C cancels and restores the terminal", async () => {
    const t = fakeTerminal();
    const result = readPassword("Password: ", t.input, t.output);
    t.type("abc\u0003");
    await expect(result).rejects.toBeInstanceOf(PromptCancelled);
    expect(t.rawModes).toEqual([true, false]);
  });
});

describe("base32", () => {
  test("matches the RFC 4648 vectors (without padding)", () => {
    const encode = (text: string) => base32Encode(new TextEncoder().encode(text));
    expect(["", "f", "fo", "foo", "foob", "fooba", "foobar"].map(encode)).toEqual([
      "",
      "MY",
      "MZXQ",
      "MZXW6",
      "MZXW6YQ",
      "MZXW6YTB",
      "MZXW6YTBOI",
    ]);
  });
});
