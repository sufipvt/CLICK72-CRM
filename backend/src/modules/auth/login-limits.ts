import { AppError } from "../../lib/errors";
import { clearWindows, hitWindow, peekWindow } from "../../lib/fixed-window";
import { logger } from "../../lib/logger";

/**
 * Login protection, docs/04 §2.3 (D-024). These are security controls, so they run whatever
 * RATE_LIMIT_ENABLED says. Redis counts; when Redis is unreachable each check fails open and the
 * Postgres account lock (`failed_login_count` / `locked_until`, see auth.service.ts) is what remains.
 *
 * Keys hold hashes only: never an email or an IP address.
 */
export const LOGIN_LIMITS = {
  /** Per IP, every attempt, all accounts. */
  ipAttempts: { limit: 30, windowMs: 15 * 60_000 },
  /** Per account + IP, failures only. The 6th attempt inside the window is refused. */
  pairFailures: { limit: 5, windowMs: 15 * 60_000 },
  /** Per account, any IP, failures only. Reaching it locks the account in Postgres. */
  accountFailures: { limit: 10, windowMs: 60 * 60_000 },
  /** How long the Postgres lock lasts. */
  lockMs: 60 * 60_000,
} as const;

export const LOGIN_KEY_PREFIX = "rl:login:";

function failOpen(err: unknown, check: string) {
  logger.warn({ err, check }, "Login limit check failed open because Redis is unreachable");
}

/** The three checks over one set of counters. Staff login has its own prefix, so the two never mix (D-030). */
export function loginLimiter(prefix: string) {
  const ipKey = (ipHash: string) => `${prefix}ip:${ipHash}`;
  const pairKey = (emailHash: string, ipHash: string) => `${prefix}pair:${emailHash}:${ipHash}`;
  const accountKey = (emailHash: string) => `${prefix}acct:${emailHash}`;

  /**
   * Runs before the password is checked. Counts the attempt for the IP, and refuses an IP or an
   * account+IP pair that is over its limit, with 429 RATE_LIMITED + Retry-After.
   * The pair is keyed by the email's hash, not the user id, so an unknown email behaves the same.
   */
  async function checkBeforeAttempt(emailHash: string, ipHash: string): Promise<void> {
    try {
      const ip = await hitWindow(ipKey(ipHash), LOGIN_LIMITS.ipAttempts.windowMs);
      if (ip.count > LOGIN_LIMITS.ipAttempts.limit) {
        throw AppError.rateLimited(ip.ttlMs / 1000, "Too many sign-in attempts. Please wait and try again.");
      }
      const pair = await peekWindow(pairKey(emailHash, ipHash));
      if (pair.count >= LOGIN_LIMITS.pairFailures.limit) {
        throw AppError.rateLimited(pair.ttlMs / 1000, "Too many sign-in attempts. Please wait and try again.");
      }
    } catch (err) {
      if (err instanceof AppError) throw err;
      failOpen(err, "before-attempt");
    }
  }

  /** Failures this hour for the account, or null when Redis could not be reached. */
  async function recordFailure(emailHash: string, ipHash: string): Promise<number | null> {
    try {
      await hitWindow(pairKey(emailHash, ipHash), LOGIN_LIMITS.pairFailures.windowMs);
      const account = await hitWindow(accountKey(emailHash), LOGIN_LIMITS.accountFailures.windowMs);
      return account.count;
    } catch (err) {
      failOpen(err, "record-failure");
      return null;
    }
  }

  /** A correct password clears the account's failure windows (the per-IP attempt window stays). */
  async function clearFailures(emailHash: string, ipHash: string): Promise<void> {
    try {
      await clearWindows(pairKey(emailHash, ipHash), accountKey(emailHash));
    } catch (err) {
      failOpen(err, "clear-failures");
    }
  }

  return { checkBeforeAttempt, recordFailure, clearFailures };
}

export const { checkBeforeAttempt, recordFailure, clearFailures } = loginLimiter(LOGIN_KEY_PREFIX);
