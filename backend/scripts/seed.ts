import { resolve } from "node:path";
import type { SystemRoleKey } from "@click72/shared";
import { config as loadDotenv } from "dotenv";
import { seedPasswordProblem, seedRefusal } from "./lib/seed-guard";

// Fills a local database with two demo businesses and sample leads (D-023, Step 2.1).
// The app modules (env.ts, the database pools) are imported inside runSeed, after the guard has passed.

interface SeedMember {
  /** Used for the user row and the membership row; also makes their fixed ids. */
  n: number;
  email: string;
  name: string;
  role: SystemRoleKey;
}

interface SeedLead {
  n: number;
  customerName: string;
  phone: string;
  altPhone?: string;
  email?: string;
  city?: string;
  state?: string;
  interestedIn?: string;
  message?: string;
  sourceN: number;
  creatorN: number;
  /** Member n to assign to, or null for unassigned. */
  assigneeN: number | null;
}

interface SeedBusiness {
  /** Third id block, different per business, so ids never clash. */
  block: string;
  name: string;
  slug: string;
  members: SeedMember[];
  team?: { name: string; managerN: number; memberNs: number[] };
  /** Open invitations (step 1.4), so the invitations screen has a row. Invited by member n = 1 (the owner). */
  invites?: { n: number; email: string; role: SystemRoleKey }[];
  leads?: SeedLead[];
}

/**
 * The seed MFA user's TOTP secret. Fixed and public on purpose: this file only runs on a local or test database
 * (seed-guard). Add it to an authenticator app by hand, or use the printed otpauth URI.
 */
export const SEED_MFA_SECRET = "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
export const SEED_MFA_EMAIL = "mfa@demo.click72.test";

/** Click 72 staff account for the admin app (step 1.6). Its key is fixed and public for the same reason. */
export const SEED_STAFF_EMAIL = "staff@click72.test";
export const SEED_STAFF_MFA_SECRET = "KRSXG5CTMVRXEZLUKRSXG5CTMVRXEZLU";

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
      // Step 1.5: two-step login is on (SEED_MFA_SECRET), so the code screen can be tried locally.
      { n: 5, email: SEED_MFA_EMAIL, name: "Demo MFA User", role: "salesperson" },
    ],
    team: { name: "Sales Team", managerN: 2, memberNs: [3, 4] },
    invites: [{ n: 1, email: "sales3@demo.click72.test", role: "salesperson" }],
    leads: [
      {
        n: 1,
        customerName: "Asha Rao",
        phone: "+91 98765 00001",
        email: "asha.rao@example.com",
        city: "Pune",
        state: "Maharashtra",
        interestedIn: "CRM Pro",
        message: "Looking for a 10-seat setup for our sales team.",
        sourceN: 1,
        creatorN: 3,
        assigneeN: 3,
      },
      {
        n: 2,
        customerName: "Vikram Mehta",
        phone: "09876500002",
        email: "vikram.mehta@example.com",
        city: "Mumbai",
        state: "Maharashtra",
        interestedIn: "Annual plan",
        sourceN: 2,
        creatorN: 3,
        assigneeN: 3,
      },
      {
        n: 3,
        customerName: "Priya Nair",
        phone: "0091 98765-00003",
        email: "priya.nair@example.com",
        city: "Bengaluru",
        state: "Karnataka",
        sourceN: 2,
        creatorN: 4,
        assigneeN: 4,
      },
      {
        n: 4,
        customerName: "Karthik Iyer",
        phone: "(98765) 00004",
        city: "Chennai",
        state: "Tamil Nadu",
        sourceN: 1,
        creatorN: 4,
        assigneeN: 4,
      },
      {
        n: 5,
        customerName: "Neha Kapoor",
        phone: "+91-98765-00005",
        city: "Delhi",
        sourceN: 2,
        creatorN: 5,
        assigneeN: 5,
      },
      {
        n: 6,
        customerName: "Rohan Desai",
        phone: "9876500006",
        city: "Ahmedabad",
        state: "Gujarat",
        sourceN: 2,
        creatorN: 1,
        assigneeN: null,
      },
      {
        n: 7,
        customerName: "Sunita Joshi",
        phone: "not-a-phone-123",
        message: "Walk-in card had unclear handwriting.",
        sourceN: 1,
        creatorN: 2,
        assigneeN: null,
      },
      {
        n: 8,
        customerName: "Asha Rao (Second Enquiry)",
        phone: "9876500008",
        email: "asha.rao@example.com",
        sourceN: 2,
        creatorN: 1,
        assigneeN: null,
      },
    ],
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
    leads: [
      {
        n: 1,
        customerName: "Kiran Verma",
        phone: "9876511111",
        sourceN: 1,
        creatorN: 2,
        assigneeN: 2,
      },
      {
        n: 2,
        customerName: "Meera Kulkarni",
        phone: "9876522222",
        sourceN: 2,
        creatorN: 1,
        assigneeN: null,
      },
    ],
  },
];

const ID_KINDS = {
  tenant: 1,
  user: 2,
  member: 3,
  team: 4,
  source: 5,
  reason: 6,
  invite: 7,
  staff: 8,
  lead: 9,
} as const;

/** Fixed, valid UUIDv7s: the same row gets the same id on every machine and every run. */
export function seedId(block: string, kind: keyof typeof ID_KINDS, n = 1): string {
  return `019b0000-0000-7000-${block}-${String(ID_KINDS[kind]).padStart(4, "0")}${String(n).padStart(8, "0")}`;
}

export const SEED_TENANT_IDS = BUSINESSES.map((b) => seedId(b.block, "tenant"));

/**
 * Every insert skips rows that already exist, so a second run changes nothing, not even passwords.
 * Returns the customer emails that can log in.
 */
export async function runSeed({ password }: { password: string }): Promise<string[]> {
  const { asPlatform, withTenant } = await import("../src/lib/db");
  const { hashPassword } = await import("../src/lib/password");
  const { createBusinessWithDefaults } = await import("../src/modules/tenant/create-business");
  const { insertLeadTx } = await import("../src/modules/leads/leads.service");
  const { hashSessionToken, randomTokenBase64Url } = await import("../src/lib/hash");
  const { encryptSecret } = await import("../src/lib/crypto");

  const passwordHash = await hashPassword(password);
  const now = new Date();

  for (const business of BUSINESSES) {
    const { block, members, team } = business;
    const tenantId = seedId(block, "tenant");

    await withTenant({ tenantId }, async (tx) => {
      // Users first: memberships point at them. Registration uses the same business creator (D-027).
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
      await createBusinessWithDefaults(tx, {
        tenantId,
        name: business.name,
        slug: business.slug,
        timezone: "Asia/Kolkata",
        defaultCountry: "IN",
        members: members.map((m) => ({
          id: seedId(block, "member", m.n),
          userId: seedId(block, "user", m.n),
          role: m.role,
        })),
        now,
        idFor: (kind, n) => seedId(block, kind, n),
        skipDuplicates: true,
      });
      // Only while MFA is still off, so a second run changes nothing.
      await tx.user.updateMany({
        where: { email: SEED_MFA_EMAIL, mfaEnabledAt: null },
        data: { mfaSecret: encryptSecret(SEED_MFA_SECRET), mfaEnabledAt: now },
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
      if (business.invites) {
        const roles = await tx.role.findMany({ where: { tenantId: null, isSystem: true } });
        // A random token nobody knows: the row is for the list screen. Invite someone for a working link.
        await tx.invitation.createMany({
          data: business.invites.map((inv) => ({
            id: seedId(block, "invite", inv.n),
            tenantId,
            email: inv.email,
            roleId: roles.find((r) => r.key === inv.role)?.id as string,
            teamId: team ? seedId(block, "team") : null,
            tokenHash: hashSessionToken(randomTokenBase64Url(32)),
            invitedBy: seedId(block, "user", 1),
            expiresAt: new Date(now.getTime() + 7 * 86_400_000),
          })),
          skipDuplicates: true,
        });
      }
      if (business.leads) {
        for (const lead of business.leads) {
          const leadId = seedId(block, "lead", lead.n);
          const exists = await tx.lead.findUnique({ where: { id: leadId }, select: { id: true } });
          if (exists) continue;
          const creator = members.find((m) => m.n === lead.creatorN);
          await insertLeadTx(
            tx,
            {
              tenantId,
              userId: seedId(block, "user", lead.creatorN),
              membershipId: seedId(block, "member", lead.creatorN),
              roleKey: creator?.role ?? "owner",
              permissions: [],
              timezone: "Asia/Kolkata",
              defaultCountry: "IN",
            },
            {
              customerName: lead.customerName,
              phone: lead.phone,
              altPhone: lead.altPhone,
              email: lead.email,
              city: lead.city,
              state: lead.state,
              interestedIn: lead.interestedIn,
              message: lead.message,
              sourceId: seedId(block, "source", lead.sourceN),
            },
            {
              leadId,
              assignedUserId: lead.assigneeN !== null ? seedId(block, "member", lead.assigneeN) : null,
              now: new Date(now.getTime() + lead.n * 1_000),
              skipAudit: true,
            },
          );
        }
      }
    });
  }

  await asPlatform((tx) =>
    tx.platformAdmin.createMany({
      data: [
        {
          id: seedId("8001", "staff"),
          email: SEED_STAFF_EMAIL,
          name: "Demo Staff",
          passwordHash,
          mfaSecret: encryptSecret(SEED_STAFF_MFA_SECRET),
          role: "support",
        },
      ],
      skipDuplicates: true,
    }),
  );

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
    const { otpauthUri } = await import("../src/lib/totp");
    console.log(`\n${SEED_MFA_EMAIL} has two-step login on. Add this key to an authenticator app: ${SEED_MFA_SECRET}`);
    console.log(`  (or as a QR code: ${otpauthUri(SEED_MFA_EMAIL, SEED_MFA_SECRET)})`);
    console.log("  It has no recovery codes; sign in with a code, then make some under account settings.");
    console.log(`\nAdmin app (staff): ${SEED_STAFF_EMAIL}, same password. Authenticator key: ${SEED_STAFF_MFA_SECRET}`);
    console.log(`  (or as a QR code: ${otpauthUri(SEED_STAFF_EMAIL, SEED_STAFF_MFA_SECRET)})`);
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
