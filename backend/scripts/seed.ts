import { resolve } from "node:path";
import { DEFAULT_LEAD_SOURCES, DEFAULT_LOST_REASONS, SYSTEM_ROLE_KEYS, type SystemRoleKey } from "@click72/shared";
import { config as loadDotenv } from "dotenv";
import { seedPasswordProblem, seedRefusal } from "./lib/seed-guard";

// Fills a local database with two demo businesses (D-023). No leads yet: Phase 2 extends this file.
// The app modules (env.ts, the database pools) are imported inside runSeed, after the guard has passed.

interface SeedMember {
  /** Used for the user row and the membership row; also makes their fixed ids. */
  n: number;
  email: string;
  name: string;
  role: SystemRoleKey;
}

interface SeedBusiness {
  /** Third id block, different per business, so ids never clash. */
  block: string;
  name: string;
  slug: string;
  members: SeedMember[];
  team?: { name: string; managerN: number; memberNs: number[] };
}

const BUSINESSES: SeedBusiness[] = [
  {
    block: "8001",
    name: "Demo Business",
    slug: "demo-business",
    members: [
      { n: 1, email: "owner@demo.click72.test", name: "Demo Owner", role: "owner" },
      { n: 2, email: "manager@demo.click72.test", name: "Demo Manager", role: "manager" },
      { n: 3, email: "sales1@demo.click72.test", name: "Demo Salesperson One", role: "salesperson" },
      { n: 4, email: "sales2@demo.click72.test", name: "Demo Salesperson Two", role: "salesperson" },
    ],
    team: { name: "Sales Team", managerN: 2, memberNs: [3, 4] },
  },
  {
    // Exists so that isolation between businesses can be checked by hand.
    block: "8002",
    name: "Second Business",
    slug: "second-business",
    members: [
      { n: 1, email: "owner@second.click72.test", name: "Second Owner", role: "owner" },
      { n: 2, email: "sales1@second.click72.test", name: "Second Salesperson", role: "salesperson" },
    ],
  },
];

const ID_KINDS = { tenant: 1, user: 2, member: 3, team: 4, source: 5, reason: 6 } as const;

/** Fixed, valid UUIDv7s: the same row gets the same id on every machine and every run. */
function seedId(block: string, kind: keyof typeof ID_KINDS, n = 1): string {
  return `019b0000-0000-7000-${block}-${String(ID_KINDS[kind]).padStart(4, "0")}${String(n).padStart(8, "0")}`;
}

export const SEED_TENANT_IDS = BUSINESSES.map((b) => seedId(b.block, "tenant"));

/**
 * Every insert skips rows that already exist, so a second run changes nothing, not even passwords.
 * Returns the emails that can log in.
 */
export async function runSeed({ password }: { password: string }): Promise<string[]> {
  const { withTenant } = await import("../src/lib/db");
  const { hashPassword } = await import("../src/lib/password");

  const passwordHash = await hashPassword(password);
  const now = new Date();

  for (const business of BUSINESSES) {
    const { block, members, team } = business;
    const tenantId = seedId(block, "tenant");

    await withTenant({ tenantId }, async (tx) => {
      const roles = await tx.role.findMany({ where: { tenantId: null, isSystem: true } });
      const roleIds = new Map(roles.map((r) => [r.key, r.id]));
      const missing = SYSTEM_ROLE_KEYS.filter((key) => !roleIds.has(key));
      if (missing.length > 0) {
        throw new Error(`System roles missing (${missing.join(", ")}). Run db:migrate first.`);
      }

      await tx.tenant.createMany({
        data: [
          { id: tenantId, name: business.name, slug: business.slug, timezone: "Asia/Kolkata", defaultCountry: "IN" },
        ],
        skipDuplicates: true,
      });
      await tx.user.createMany({
        data: members.map((m) => ({
          id: seedId(block, "user", m.n),
          email: m.email,
          name: m.name,
          passwordHash,
          emailVerifiedAt: now,
        })),
        skipDuplicates: true,
      });
      await tx.tenantUser.createMany({
        data: members.map((m) => ({
          id: seedId(block, "member", m.n),
          tenantId,
          userId: seedId(block, "user", m.n),
          roleId: roleIds.get(m.role) as string,
          joinedAt: now,
        })),
        skipDuplicates: true,
      });
      if (team) {
        const teamId = seedId(block, "team");
        await tx.team.createMany({ data: [{ id: teamId, tenantId, name: team.name }], skipDuplicates: true });
        await tx.teamMember.createMany({
          data: [team.managerN, ...team.memberNs].map((n) => ({
            tenantId,
            teamId,
            tenantUserId: seedId(block, "member", n),
            isManager: n === team.managerN,
          })),
          skipDuplicates: true,
        });
      }
      await tx.leadSource.createMany({
        data: DEFAULT_LEAD_SOURCES.map((s, i) => ({ id: seedId(block, "source", i + 1), tenantId, ...s })),
        skipDuplicates: true,
      });
      await tx.lostReason.createMany({
        data: DEFAULT_LOST_REASONS.map((r, i) => ({
          id: seedId(block, "reason", i + 1),
          tenantId,
          sortOrder: i + 1,
          ...r,
        })),
        skipDuplicates: true,
      });
      await tx.tenantCounter.createMany({ data: [{ tenantId, key: "lead_number", value: 0 }], skipDuplicates: true });
    });
  }

  return BUSINESSES.flatMap((b) => b.members.map((m) => m.email));
}

async function main(): Promise<number> {
  loadDotenv({ path: resolve(import.meta.dir, "../.env"), quiet: true });
  loadDotenv({ path: resolve(import.meta.dir, "../../.env"), quiet: true });

  const password = process.env.SEED_USER_PASSWORD;
  const refusal = seedRefusal(process.env) ?? seedPasswordProblem(password);
  if (refusal || !password) {
    console.error(`db:seed refused: ${refusal}`);
    return 1;
  }

  try {
    const emails = await runSeed({ password });
    console.log(`Demo data is ready. Logins (password: SEED_USER_PASSWORD from when each user was first created):`);
    for (const email of emails) console.log(`  ${email}`);
    return 0;
  } catch (err) {
    console.error(`db:seed failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    const { closeDb } = await import("../src/lib/db");
    await closeDb();
  }
}

if (import.meta.main) process.exit(await main());
