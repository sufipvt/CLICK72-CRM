import { env } from "../../config/env";

// Auth email templates (D-027): plain text + HTML, every value escaped, links built from PUBLIC_APP_URL.
// Subjects never hold a token, a link or an email address.

export interface RenderedEmail {
  template: string;
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** An app link; the token goes in the query string, encoded. */
export function appLink(path: string, token?: string): string {
  const url = new URL(path, env.PUBLIC_APP_URL);
  if (token) url.searchParams.set("token", token);
  return url.toString();
}

/** Builds both bodies from the same paragraphs, so text and HTML never say different things. */
function render(
  template: string,
  subject: string,
  name: string,
  paragraphs: string[],
  action?: { label: string; url: string },
): RenderedEmail {
  const greeting = `Hello ${name},`;
  const footer = "Click 72 CRM";
  const text = [greeting, ...paragraphs, ...(action ? [`${action.label}: ${action.url}`] : []), footer].join("\n\n");
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    ...paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`),
    ...(action ? [`<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>`] : []),
    `<p>${escapeHtml(footer)}</p>`,
  ].join("\n");
  return { template, subject, text, html };
}

export const templates = {
  verifyEmail: (name: string, token: string) =>
    render(
      "verify_email",
      "Confirm your email address",
      name,
      [
        "Thanks for signing up for Click 72 CRM. Please confirm your email address.",
        "This link works once and expires in 24 hours. If you did not sign up, you can ignore this email.",
      ],
      { label: "Confirm my email", url: appLink("/verify-email", token) },
    ),

  resetPassword: (name: string, token: string) =>
    render(
      "reset_password",
      "Reset your password",
      name,
      [
        "Someone asked to reset the password for your Click 72 CRM account.",
        "This link works once and expires in 30 minutes. If it was not you, ignore this email: your password stays the same.",
      ],
      { label: "Choose a new password", url: appLink("/reset-password", token) },
    ),

  accountLocked: (name: string, token: string) =>
    render(
      "account_locked",
      "Your account was locked",
      name,
      [
        "Your Click 72 CRM account was locked for 1 hour after too many wrong passwords.",
        "If this was you, wait an hour or choose a new password now. If it was not you, choose a new password now: someone may be guessing it.",
        "This link works once and expires in 30 minutes.",
      ],
      { label: "Choose a new password", url: appLink("/reset-password", token) },
    ),

  signupExists: (name: string) =>
    render(
      "signup_exists",
      "Someone tried to sign up with your email",
      name,
      [
        "Someone tried to create a new Click 72 CRM account with your email address. You already have an account, so nothing was created.",
        "If it was you, sign in instead. If you forgot your password, you can reset it. If it was not you, you can ignore this email.",
      ],
      { label: "Reset my password", url: appLink("/forgot-password") },
    ),

  /** Step 1.4 (D-028). `name` is the invited email: the person may have no account (and no name) yet. */
  invite: (to: string, business: string, role: string, inviter: string | null, token: string) =>
    render(
      "invite",
      "You're invited to join a business on Click 72 CRM",
      to,
      [
        `${inviter ?? "Someone"} invited you to join ${business} on Click 72 CRM as ${role}.`,
        "This link works once and expires in 7 days. If you were not expecting this, you can ignore this email.",
      ],
      { label: "Accept the invitation", url: appLink("/accept-invite", token) },
    ),

  /** Step 1.5 (D-029). */
  mfaEnabled: (name: string) =>
    render(
      "mfa_enabled",
      "Two-step login was turned on",
      name,
      [
        "Two-step login was just turned on for your Click 72 CRM account. Signing in now also needs a code from your authenticator app. Your other devices were signed out.",
        "Keep your recovery codes somewhere safe: each one works once if you lose your phone.",
        "If this was not you, reset your password now and tell your business owner.",
      ],
      { label: "Reset my password", url: appLink("/forgot-password") },
    ),

  mfaDisabled: (name: string) =>
    render(
      "mfa_disabled",
      "Two-step login was turned off",
      name,
      [
        "Two-step login was just turned off for your Click 72 CRM account. Signing in now needs only your password.",
        "If this was not you, reset your password now and tell your business owner.",
      ],
      { label: "Reset my password", url: appLink("/forgot-password") },
    ),

  passwordChanged: (name: string) =>
    render(
      "password_changed",
      "Your password was changed",
      name,
      [
        "The password for your Click 72 CRM account was just changed. Devices signed in with the old password were signed out.",
        "If this was not you, reset your password now and tell your business owner.",
      ],
      { label: "Reset my password", url: appLink("/forgot-password") },
    ),
};
