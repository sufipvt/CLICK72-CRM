import { decryptSecret } from "../../src/lib/crypto";
import { type AuthEmailJob, authEmailQueueForTests } from "../../src/modules/auth/auth-email.queue";
import type { OutgoingEmail, SendEmail } from "../../src/modules/email/email.service";

// Routes add real jobs to the auth-email queue in the test Redis; no worker runs in tests, so they wait there.

/** Empties the queue. Call before each test. */
export async function clearAuthEmailJobs(): Promise<void> {
  await authEmailQueueForTests().obliterate({ force: true });
}

export async function queuedAuthEmails(): Promise<{ id: string; data: AuthEmailJob }[]> {
  const jobs = await authEmailQueueForTests().getJobs(["waiting", "delayed", "prioritized", "active"]);
  return jobs.map((j) => ({ id: j.id as string, data: j.data }));
}

/** The raw link token carried (encrypted) by the only queued job of `kind`. For invites, tokenId is the invitation id. */
export async function queuedToken(
  kind: "verify" | "reset" | "locked" | "invite",
): Promise<{ tokenId: string; token: string }> {
  const jobs = (await queuedAuthEmails()).filter((j) => j.data.kind === kind);
  if (jobs.length !== 1) throw new Error(`Expected one queued ${kind} email, found ${jobs.length}`);
  const data = jobs[0]?.data as { tokenId?: string; invitationId?: string; token: string };
  return { tokenId: (data.tokenId ?? data.invitationId) as string, token: decryptSecret(data.token) };
}

/** A fake provider that records what would have been sent. */
export function recordingSender(): { send: SendEmail; sent: OutgoingEmail[] } {
  const sent: OutgoingEmail[] = [];
  return {
    sent,
    send: async (email) => {
      sent.push(email);
    },
  };
}
