import { Queue } from "bullmq";
import { encryptSecret } from "../../lib/crypto";
import { queueWithin } from "../../lib/queue-within";
import { createBullMqConnection } from "../../lib/redis";

// `auth-email` queue (docs/06 §2, D-027). Routes commit their rows first, then call queueAuthEmail.

export const AUTH_EMAIL_QUEUE = "auth-email";

/** docs/06: 30 s, 2 m, 10 m between tries, then the job fails (4 tries in all). */
export const AUTH_EMAIL_BACKOFF_MS = [30_000, 120_000, 600_000] as const;

/**
 * What the worker needs. `token` is the raw link token encrypted with encryptSecret (only its hash is in
 * Postgres, so the worker could not build the link otherwise). No email address: the worker reads it from
 * the user row, so Redis never holds one.
 */
export type AuthEmailJob =
  | { kind: "verify"; tokenId: string; token: string }
  | { kind: "reset"; tokenId: string; token: string }
  | { kind: "locked"; tokenId: string; token: string }
  | { kind: "password_changed"; tokenId: string }
  | { kind: "signup_exists"; userId: string; noticeId: string }
  /** Step 1.4 (D-028). tenantId lets the worker read the invitation through RLS (db.asWorker). */
  | { kind: "invite"; tenantId: string; invitationId: string; token: string }
  /** Step 1.5 (D-029): a security notice to the account's own address. Nothing secret in the job. */
  | { kind: "notice"; userId: string; noticeId: string; template: NoticeTemplate };

export type NoticeTemplate = "mfa_enabled" | "mfa_disabled" | "password_changed";

/** Deterministic, no ":" (BullMQ refuses it in custom ids). */
export function authEmailJobId(job: AuthEmailJob): string {
  if (job.kind === "signup_exists" || job.kind === "notice") return `auth-${job.noticeId}`;
  if (job.kind === "invite") return `invite-${job.invitationId}`;
  if (job.kind === "password_changed") return `auth-${job.tokenId}-changed`;
  return `auth-${job.tokenId}`;
}

let queue: Queue<AuthEmailJob> | undefined;

// Created on first use, so importing the app (tests, scripts) opens no Redis connection.
function authEmailQueue(): Queue<AuthEmailJob> {
  queue ??= new Queue<AuthEmailJob>(AUTH_EMAIL_QUEUE, { connection: createBullMqConnection() });
  return queue;
}

/** For tests: read back what a route queued. */
export function authEmailQueueForTests(): Queue<AuthEmailJob> {
  return authEmailQueue();
}

export async function closeAuthEmailQueue(): Promise<void> {
  await queue?.close();
  queue = undefined;
}

/** Encrypts a raw token for job data. */
export function sealToken(rawToken: string): string {
  return encryptSecret(rawToken);
}

/** Never throws and never fails the request: a lost job is recovered by "resend" / "forgot password" again. */
export async function queueAuthEmail(job: AuthEmailJob): Promise<boolean> {
  const jobId = authEmailJobId(job);
  return queueWithin("auth-email", { jobId, kind: job.kind }, () =>
    authEmailQueue().add(job.kind, job, {
      jobId,
      attempts: AUTH_EMAIL_BACKOFF_MS.length + 1,
      backoff: { type: "auth-email" },
      removeOnComplete: true,
      // Failed jobs keep an encrypted token; drop them after a day.
      removeOnFail: { age: 86_400 },
    }),
  );
}
