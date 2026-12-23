import { decryptSecret } from "../../lib/crypto";
import { db } from "../../lib/db";
import { logger } from "../../lib/logger";
import { type SendEmail, sendEmail } from "../email/email.service";
import { type RenderedEmail, templates } from "../email/templates";
import type { AuthEmailJob } from "./auth-email.queue";
import { authEmailJobId } from "./auth-email.queue";

type TokenTable = "verification" | "reset";

interface TokenState {
  usedAt: Date | null;
  expiresAt: Date;
  sentAt: Date | null;
  user: { email: string; name: string; status: string; emailVerifiedAt: Date | null };
}

async function readToken(table: TokenTable, id: string): Promise<TokenState | null> {
  const include = { user: { select: { email: true, name: true, status: true, emailVerifiedAt: true } } };
  return db.asWorkerGlobal((tx) =>
    table === "verification"
      ? tx.emailVerification.findUnique({ where: { id }, include })
      : tx.passwordReset.findUnique({ where: { id }, include }),
  );
}

async function markSent(table: TokenTable, id: string): Promise<void> {
  const data = { sentAt: new Date() };
  await db.asWorkerGlobal((tx) =>
    table === "verification"
      ? tx.emailVerification.updateMany({ where: { id, sentAt: null }, data })
      : tx.passwordReset.updateMany({ where: { id, sentAt: null }, data }),
  );
}

/** Why a token email is not sent, or null when it should go out. Re-read at run time, so the job is idempotent. */
function tokenSkipReason(row: TokenState | null, table: TokenTable, now: Date): string | null {
  if (!row) return "missing";
  if (row.sentAt) return "already_sent";
  if (row.usedAt) return "used";
  if (row.expiresAt <= now) return "expired";
  if (row.user.status !== "active") return "user_inactive";
  if (table === "verification" && row.user.emailVerifiedAt) return "already_verified";
  return null;
}

export type AuthEmailResult = "sent" | "skipped";

/**
 * One `auth-email` job (D-027). Token emails go out only while the token is unused, unexpired, not yet sent
 * and its user active; `sent_at` is set after the provider accepted it, so running the job again sends nothing.
 * A send failure throws, BullMQ retries (30 s, 2 m, 10 m) and `sent_at` stays NULL.
 * `send` is a parameter so tests can record instead of sending.
 */
export async function processAuthEmail(job: AuthEmailJob, send: SendEmail = sendEmail): Promise<AuthEmailResult> {
  const now = new Date();
  const jobId = authEmailJobId(job);
  const skip = (reason: string): AuthEmailResult => {
    logger.info({ jobId, kind: job.kind, reason }, "Auth email skipped");
    return "skipped";
  };
  const deliver = async (to: string, email: RenderedEmail) => {
    await send({ ...email, to, idempotencyKey: jobId });
  };

  if (job.kind === "verify" || job.kind === "reset" || job.kind === "locked") {
    const table: TokenTable = job.kind === "verify" ? "verification" : "reset";
    const row = await readToken(table, job.tokenId);
    const reason = tokenSkipReason(row, table, now);
    if (reason || !row) return skip(reason ?? "missing");

    const token = decryptSecret(job.token);
    const render =
      job.kind === "verify"
        ? templates.verifyEmail
        : job.kind === "reset"
          ? templates.resetPassword
          : templates.accountLocked;
    await deliver(row.user.email, render(row.user.name, token));
    await markSent(table, job.tokenId);
    return "sent";
  }

  // shortcut: these two have no sent_at, so a manual re-run of the same job sends again; BullMQ's jobId and
  // Resend's Idempotency-Key stop accidental repeats. Add a notice table if that ever matters.
  if (job.kind === "password_changed") {
    const row = await readToken("reset", job.tokenId);
    if (!row?.usedAt) return skip("not_used");
    return deliver(row.user.email, templates.passwordChanged(row.user.name)).then(() => "sent" as const);
  }

  const user = await db.asWorkerGlobal((tx) =>
    tx.user.findUnique({ where: { id: job.userId }, select: { email: true, name: true, status: true } }),
  );
  if (user?.status !== "active") return skip("user_inactive");
  await deliver(user.email, templates.signupExists(user.name));
  return "sent";
}
