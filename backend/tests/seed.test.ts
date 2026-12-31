import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { resolve } from "node:path";
import { DEFAULT_LEAD_SOURCES, DEFAULT_LOST_REASONS } from "@click72/shared";
import type { Client } from "pg";
import { seedPasswordProblem, seedRefusal } from "../scripts/lib/seed-guard";
import { runSeed, SEED_TENANT_IDS } from "../scripts/seed";
import { withTenant } from "../src/lib/db";
import { verifyPassword } from "../src/lib/password";
import { connectAdminClient, resetTestTables } from "./helpers/test-db";

const PASSWORD = "seed-test-password";
const [tenantA, tenantB] = SEED_TENANT_IDS as [string, string];
const TABLES = [
  "tenants",
  "platform_admins",
  "users",
  "roles",
  "tenant_users",
  "teams",
  "team_members",
  "lead_sources",
  "lost_reasons",
  "tenant_counters",
  "leads",
];

let admin: Client;

async function rowCounts(): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of TABLES) {
    const { rows } = await admin.query(`SELECT count(*)::int AS n FROM ${table}`);
    counts[table] = rows[0].n;
  }
  return counts;
}

function runSeedScript(overrides: Record<string, string>) {
  const proc = Bun.spawnSync(["bun", "run", "scripts/seed.ts"], {
    cwd: resolve(import.meta.dir, ".."),
    env: { ...process.env, SEED_USER_PASSWORD: PASSWORD, ...overrides },
  });
  return { exitCode: proc.exitCode, output: `${proc.stdout}${proc.stderr}` };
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

describe("db:seed", () => {
  test("creates both businesses, and a second run changes nothing", async () => {
    await runSeed({ password: PASSWORD });
    const first = await rowCounts();
    expect(first).toEqual({
      tenants: 2,
      platform_admins: 1,
      users: 7,
      roles: 3,
      tenant_users: 7,
      teams: 1,
      team_members: 3,
      lead_sources: DEFAULT_LEAD_SOURCES.length * 2,
      lost_reasons: DEFAULT_LOST_REASONS.length * 2,
      tenant_counters: 2,
      leads: 10,
    });
    const staffBefore = (await admin.query("SELECT * FROM platform_admins")).rows;
    expect(staffBefore[0]).toMatchObject({ email: "staff@click72.test", role: "support", status: "active" });
    const usersBefore = (await admin.query("SELECT * FROM users ORDER BY id")).rows;

    await runSeed({ password: "a-different-password" });
    expect(await rowCounts()).toEqual(first);
    const usersAfter = (await admin.query("SELECT * FROM users ORDER BY id")).rows;
    expect(usersAfter).toEqual(usersBefore);
    expect((await admin.query("SELECT * FROM platform_admins")).rows).toEqual(staffBefore);
    expect(await verifyPassword(PASSWORD, usersAfter[0].password_hash)).toBe(true);
  });

  test("gives the demo business its roles, team manager, defaults and lead counter", async () => {
    await runSeed({ password: PASSWORD });
    await withTenant({ tenantId: tenantA }, async (tx) => {
      const members = await tx.tenantUser.findMany({
        include: { role: true, teamMembers: true },
        orderBy: { id: "asc" },
      });
      expect(members.map((m) => m.role.key)).toEqual(["owner", "manager", "salesperson", "salesperson", "salesperson"]);
      expect(members.map((m) => m.teamMembers.map((t) => t.isManager))).toEqual([[], [true], [false], [false], []]);

      const reasons = await tx.lostReason.findMany({ orderBy: { sortOrder: "asc" } });
      expect(reasons.map((r) => r.label)).toEqual(DEFAULT_LOST_REASONS.map((r) => r.label));
      expect(reasons.filter((r) => r.requiresNote).map((r) => r.label)).toEqual(["Other"]);

      const counters = await tx.tenantCounter.findMany();
      expect(counters.map((c) => [c.key, c.value])).toEqual([["lead_number", 8n]]);
    });
  });

  test("Business B cannot see Business A's lead sources", async () => {
    await runSeed({ password: PASSWORD });
    await withTenant({ tenantId: tenantB }, async (tx) => {
      const visible = await tx.leadSource.findMany();
      expect(visible.length).toBe(DEFAULT_LEAD_SOURCES.length);
      expect(visible.every((s) => s.tenantId === tenantB)).toBe(true);
      expect(await tx.leadSource.findMany({ where: { tenantId: tenantA } })).toEqual([]);
    });
  });
});

describe("db:seed guard", () => {
  // config/env.ts also exits 1 on a bad environment, so the exit code alone would prove nothing:
  // the seed's own message must appear, and env.ts must not have been reached.
  const ENV_TS_FAILURE = "Invalid environment configuration";

  test("refuses NODE_ENV=production with its own message and writes nothing", async () => {
    // An empty SESSION_PEPPER makes env.ts fail if it is ever loaded before the guard.
    const { exitCode, output } = runSeedScript({ NODE_ENV: "production", SESSION_PEPPER: "" });
    expect(exitCode).toBe(1);
    expect(output).toContain("db:seed refused: NODE_ENV is production.");
    expect(output).not.toContain(ENV_TS_FAILURE);
    expect((await rowCounts()).tenants).toBe(0);
  });

  test("refuses a database that is not local, before env.ts is loaded", () => {
    const { exitCode, output } = runSeedScript({
      DATABASE_URL: "postgresql://c72_app:not-a-real-password@db.example.com:5432/click72",
      SESSION_PEPPER: "",
    });
    expect(exitCode).toBe(1);
    expect(output).toContain('db:seed refused: Database "click72" on db.example.com:5432');
    expect(output).not.toContain("not-a-real-password");
    expect(output).not.toContain(ENV_TS_FAILURE);
  });

  test("allows only *_dev, *_test and the compose database", () => {
    const refusal = (DATABASE_URL: string | undefined, extra = {}) => seedRefusal({ DATABASE_URL, ...extra });
    expect(refusal("postgresql://u:p@localhost:5435/click72")).toBeNull();
    expect(refusal("postgresql://u:p@127.0.0.1:6000/click72", { POSTGRES_PORT: "6000" })).toBeNull();
    expect(refusal("postgresql://u:p@localhost:5435/click72_dev?schema=public")).toBeNull();
    expect(refusal("postgresql://u:p@localhost:5435/click72_test")).toBeNull();

    expect(refusal("postgresql://u:p@localhost:5435/click72_prod")).toContain("click72_prod");
    expect(refusal("postgresql://u:p@localhost:5432/click72")).toContain("localhost:5432");
    expect(refusal("not a url")).toContain("not a valid URL");
    expect(refusal(undefined)).toContain("not set");
    expect(refusal("postgresql://u:p@localhost:5435/click72_dev", { NODE_ENV: "production" })).toContain("production");
  });

  test("checks DATABASE_URL_PLATFORM too, because the staff account is written through it", () => {
    const refusal = (DATABASE_URL_PLATFORM: string) =>
      seedRefusal({ DATABASE_URL: "postgresql://u:p@localhost:5435/click72", DATABASE_URL_PLATFORM });
    expect(refusal("postgresql://u:p@localhost:5435/click72")).toBeNull();
    expect(refusal("")).toBeNull();
    expect(refusal("postgresql://u:p@db.example.com:5432/click72")).toContain("db.example.com");
    expect(refusal("not a url")).toContain("DATABASE_URL_PLATFORM is not a valid URL");
  });

  test("needs a password of at least 10 characters", () => {
    expect(seedPasswordProblem(undefined)).toContain("not set");
    expect(seedPasswordProblem("")).toContain("not set");
    expect(seedPasswordProblem("123456789")).toContain("at least 10");
    expect(seedPasswordProblem("1234567890")).toBeNull();
  });
});
