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
 * Checks a new password against docs/04 §2.1. Returns a message for the person choosing it, or null when it is fine.
 * TODO(Phase 1): also reject the bundled breached/common password list (docs/04 §2.1).
 */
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
  return null;
}
