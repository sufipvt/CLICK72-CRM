import { parseArgs } from "node:util";
import type { PlatformAdminRole } from "@click72/shared";
import { z } from "zod";
import { env } from "../src/config/env";
import { encryptSecret } from "../src/lib/crypto";
import { closeDb, db } from "../src/lib/db";
import { hashPassword, passwordProblem } from "../src/lib/password";
import { uuidv7 } from "../src/lib/time";
import { generateTotpSecret, otpauthUri } from "../src/lib/totp";
import { readPassword } from "./lib/read-password";

// Creates a Click 72 staff account (super admin). There is no sign-up for staff (docs/04 §4), so the first
// account can only come from here (D-023).

const USAGE = 'Usage: bun run --cwd backend db:bootstrap-admin --email <email> --name "<full name>" [--additional]';
const ROLE: PlatformAdminRole = "superadmin";

const inputSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("--email must be a valid email address.")),
  name: z.string().trim().min(1, "--name is required.").max(120, "--name can be at most 120 characters."),
});

/** A problem the person running the command can fix; the message is shown as it is. */
export class BootstrapError extends Error {}

export interface BootstrapInput {
  email: string;
  name: string;
  password: string;
  /** Allows a second active super admin. */
  additional?: boolean;
}

/** Returns the otpauth:// URI. It holds the MFA secret: show it once, never log it. */
export async function bootstrapPlatformAdmin(input: BootstrapInput): Promise<{ adminId: string; otpauth: string }> {
  const parsed = inputSchema.safeParse({ email: input.email, name: input.name });
  if (!parsed.success) throw new BootstrapError(parsed.error.issues.map((i) => i.message).join(" "));
  const { email, name } = parsed.data;

  const problem = passwordProblem(input.password, email);
  if (problem) throw new BootstrapError(problem);

  const adminId = uuidv7();
  const totpSecret = generateTotpSecret();
  const passwordHash = await hashPassword(input.password);
  const mfaSecret = encryptSecret(totpSecret);

  await db.asPlatform(async (tx) => {
    if (await tx.platformAdmin.findUnique({ where: { email } })) {
      throw new BootstrapError("A staff account with this email already exists.");
    }
    const activeSuperAdmins = await tx.platformAdmin.count({ where: { role: ROLE, status: "active" } });
    if (activeSuperAdmins > 0 && !input.additional) {
      throw new BootstrapError("An active super admin already exists. Pass --additional to create another one.");
    }

    await tx.platformAdmin.create({ data: { id: adminId, email, name, passwordHash, mfaSecret, role: ROLE } });
    // Nobody is logged in here, and the actor column is required, so the new account is its own actor.
    await tx.platformAuditLog.create({
      data: {
        id: uuidv7(),
        platformAdminId: adminId,
        action: "platform_admin.bootstrap",
        targetType: "platform_admin",
        targetId: adminId,
        metadata: { role: ROLE, additional: activeSuperAdmins > 0, via: "cli" },
      },
    });
  });

  return { adminId, otpauth: otpauthUri(email, totpSecret) };
}

async function askForPassword(): Promise<string> {
  if (!process.stdin.isTTY) {
    if (!env.BOOTSTRAP_ADMIN_PASSWORD) {
      throw new BootstrapError("No terminal to ask for the password. Set BOOTSTRAP_ADMIN_PASSWORD for this one run.");
    }
    return env.BOOTSTRAP_ADMIN_PASSWORD;
  }
  const password = await readPassword("Password (not shown): ", process.stdin, process.stdout);
  const repeated = await readPassword("Repeat the password: ", process.stdin, process.stdout);
  if (password !== repeated) throw new BootstrapError("The two passwords are different. Nothing was created.");
  return password;
}

async function main(): Promise<number> {
  try {
    const { values } = parseArgs({
      options: { email: { type: "string" }, name: { type: "string" }, additional: { type: "boolean" } },
    });
    if (!values.email || !values.name) throw new BootstrapError(USAGE);

    const password = await askForPassword();
    const { otpauth } = await bootstrapPlatformAdmin({
      email: values.email,
      name: values.name,
      password,
      additional: values.additional,
    });
    process.stdout.write(
      `Super admin created.\n\nAdd this to an authenticator app now. It is shown only once:\n\n${otpauth}\n\n`,
    );
    return 0;
  } catch (err) {
    process.stderr.write(`db:bootstrap-admin failed: ${err instanceof Error ? err.message : String(err)}\n`);
    return 1;
  } finally {
    await closeDb();
  }
}

if (import.meta.main) process.exit(await main());
