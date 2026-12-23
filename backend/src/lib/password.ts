import { readFileSync } from "node:fs";
import { resolve } from "node:path";

// docs/04 §2.1: Argon2id with at least 19 MiB of memory and 2 passes.
const ARGON2_MEMORY_KIB = 19_456;
const ARGON2_PASSES = 2;

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

export async function hashPassword(plain: string): Promise<string> {
  return Bun.password.hash(plain, {
    algorithm: "argon2id",
    memoryCost: ARGON2_MEMORY_KIB,
    timeCost: ARGON2_PASSES,
  });
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return Bun.password.verify(plain, hash);
}

/**
 * Checked when the email matches no user, so an unknown email costs the same time as a wrong password
 * (docs/04 §2.3). The password it was made from was random and thrown away, so nothing matches it.
 * A test keeps its m/t settings equal to the ones above.
 */
export const DUMMY_PASSWORD_HASH =
  "$argon2id$v=19$m=19456,t=2,p=1$7KKMzdmj6WMWQCSAkYjUCYsK6qRu9XT/+O0yzuCaLZE$L9zWJC3sP4UAvlr1fwgRwOpG0ZCx7carP3voQEcbxXU";

const ARGON2ID_PARAMS = /^\$argon2id\$v=\d+\$m=(\d+),t=(\d+),p=\d+\$/;

/** True when a stored hash was made with other settings than today's, so login should re-hash it (docs/04 §2.1). */
export function needsRehash(hash: string): boolean {
  const match = ARGON2ID_PARAMS.exec(hash);
  if (!match) return true;
  return Number(match[1]) !== ARGON2_MEMORY_KIB || Number(match[2]) !== ARGON2_PASSES;
}

/** The bundled common/breached list (source and filter in the file's header, D-027), read once. */
const COMMON_PASSWORDS: ReadonlySet<string> = new Set(
  readFileSync(resolve(import.meta.dir, "../data/common-passwords.txt"), "utf8")
    .split("\n")
    .filter((line) => line.length > 0 && !line.startsWith("#")),
);

/** Checks a new password against docs/04 §2.1. Returns a message for the person choosing it, or null when it is fine. */
export function passwordProblem(password: string, email: string): string | null {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return `Use at least ${PASSWORD_MIN_LENGTH} characters for the password.`;
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return `Use at most ${PASSWORD_MAX_LENGTH} characters for the password.`;
  }
  const localPart = email.split("@")[0]?.toLowerCase();
  if (localPart && password.toLowerCase().includes(localPart)) {
    return "The password must not contain the first part of the email address.";
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    return "This password is too common and easy to guess. Choose another one.";
  }
  return null;
}
