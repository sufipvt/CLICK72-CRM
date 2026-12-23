import { env } from "../../config/env";
import { hashEmail } from "../../lib/hash";
import { logger } from "../../lib/logger";

// Outgoing email (D-027). Called by the worker only, never inside a request or a transaction.
// No mail library: both providers are one HTTPS/HTTP call with fetch.

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Same key for the same logical email, so a retried send is delivered once (Resend keeps it 24 h). */
  idempotencyKey: string;
  /** Template name, for logs: the only thing about the email we log besides the hashed recipient. */
  template: string;
}

export type SendEmail = (email: OutgoingEmail) => Promise<void>;

const RESEND_URL = "https://api.resend.com/emails"; // fixed host: the only outbound host for email
const TIMEOUT_MS = 10_000;

/** "Click 72 CRM <no-reply@mail.click72.com>" → name and address (env.ts checks the shape). */
function parseFrom(from: string): { name: string; email: string } {
  const match = /^(.*)<([^>]+)>$/.exec(from);
  return { name: match?.[1]?.trim() ?? "", email: match?.[2]?.trim() ?? from };
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<void> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
    redirect: "error",
  });
  if (!res.ok) {
    // The response body may echo the recipient, so only the status goes into the error.
    throw new Error(`Email provider answered ${res.status}`);
  }
}

/** Production: Resend's HTTP API. */
export async function sendViaResend(email: OutgoingEmail): Promise<void> {
  if (!env.EMAIL_API_KEY) throw new Error("EMAIL_API_KEY is not set");
  await post(
    RESEND_URL,
    { Authorization: `Bearer ${env.EMAIL_API_KEY}`, "Idempotency-Key": email.idempotencyKey },
    { from: env.EMAIL_FROM, to: [email.to], subject: email.subject, text: email.text, html: email.html },
  );
}

/** Local: Mailpit's send API (http://localhost:8025, UI on the same port). It has no idempotency support. */
export async function sendViaMailpit(email: OutgoingEmail): Promise<void> {
  const from = parseFrom(env.EMAIL_FROM);
  await post(
    new URL("/api/v1/send", env.MAILPIT_URL).toString(),
    {},
    {
      From: { Email: from.email, Name: from.name },
      To: [{ Email: email.to }],
      Subject: email.subject,
      Text: email.text,
      HTML: email.html,
    },
  );
}

export const sendEmail: SendEmail = async (email) => {
  await (env.EMAIL_PROVIDER === "resend" ? sendViaResend(email) : sendViaMailpit(email));
  logger.info({ template: email.template, toHash: hashEmail(email.to) }, "Email sent");
};
