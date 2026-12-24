import { AppError } from "../../lib/errors";
import { hitWindow } from "../../lib/fixed-window";
import { logger } from "../../lib/logger";

/**
 * Limits for sign-up, verification and password reset (docs/04 §2.4, D-027). Security controls like the login
 * limits: they run whatever RATE_LIMIT_ENABLED says and fail open when Redis is unreachable. Keys hold hashes only.
 * An email limit answers the same for known and unknown addresses, so it reveals nothing.
 */
export const ACCOUNT_LIMITS = {
  register: { ip: 5, email: 3 },
  resendVerification: { ip: 10, email: 3 },
  forgotPassword: { ip: 10, email: 3 },
  verifyEmail: { ip: 30 },
  resetPassword: { ip: 30 },
  invitationLookup: { ip: 30 },
  invitationAccept: { ip: 30 },
} as const;

export type AccountAction = keyof typeof ACCOUNT_LIMITS;

export const ACCOUNT_KEY_PREFIX = "rl:account:";
const WINDOW_MS = 60 * 60_000;
const MESSAGE = "Too many requests. Please wait a while and try again.";

async function hit(key: string, limit: number): Promise<void> {
  try {
    const { count, ttlMs } = await hitWindow(key, WINDOW_MS);
    if (count > limit) throw AppError.rateLimited(ttlMs / 1000, MESSAGE);
  } catch (err) {
    if (err instanceof AppError) throw err;
    logger.warn({ err, key: key.split(":").slice(0, 3).join(":") }, "Account limit check failed open");
  }
}

/** Counts this request for the IP and, when given, the email hash; 429 RATE_LIMITED + Retry-After when over. */
export async function checkAccountLimits(action: AccountAction, ipHash: string, emailHash?: string): Promise<void> {
  const limits: { ip: number; email?: number } = ACCOUNT_LIMITS[action];
  await hit(`${ACCOUNT_KEY_PREFIX}${action}:ip:${ipHash}`, limits.ip);
  if (emailHash && limits.email) await hit(`${ACCOUNT_KEY_PREFIX}${action}:email:${emailHash}`, limits.email);
}
