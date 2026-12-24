import { z } from "@hono/zod-openapi";
import { PASSWORD_MAX_LENGTH } from "../../lib/password";

export const LoginBodySchema = z
  .strictObject({
    email: z
      .string()
      .trim()
      .max(254, "Enter a valid email address.")
      .pipe(z.email("Enter a valid email address."))
      .openapi({ example: "owner@demo.click72.test" }),
    // Max length so a huge password cannot make Argon2 burn CPU. Policy rules apply when one is chosen, not here.
    password: z
      .string()
      .min(1, "Enter your password.")
      .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters for the password.`)
      .openapi({ example: "correct horse battery" }),
  })
  .openapi("LoginRequest");

export const LoginResponseSchema = z
  .object({
    mfaRequired: z.boolean().openapi({
      description:
        "true: the password was right and the user has two-factor sign-in on. The cookie holds a session that " +
        "only works for the code step (step 1.5) and logout; every other route answers 401 MFA_REQUIRED.",
    }),
  })
  .openapi("LoginResponse");

// ---- Sign-up, verification and password reset (step 1.3, D-027)

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, "Enter a valid email address.")
  .pipe(z.email("Enter a valid email address."))
  .openapi({ example: "owner@example.com" });

// The policy (length, common passwords, email in the password) is checked in the service, with a field message.
export const NewPasswordSchema = z
  .string()
  .min(1, "Choose a password.")
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters for the password.`)
  .openapi({ example: "a long passphrase you like" });

export const LinkTokenSchema = z
  .string()
  .min(1, "This link has expired or was already used.")
  .max(200, "This link has expired or was already used.")
  .openapi({ description: "The `token` query parameter of the emailed link." });

export const RegisterBodySchema = z
  .strictObject({
    name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters for your name."),
    email: EmailSchema,
    password: NewPasswordSchema,
    businessName: z
      .string()
      .trim()
      .min(1, "Enter your business name.")
      .max(120, "Use at most 120 characters for the business name."),
    timezone: z.string().max(64).optional().openapi({
      example: "Asia/Kolkata",
      description: "The browser's IANA time zone. Anything not usable falls back to Asia/Kolkata; editable later.",
    }),
    country: z.string().max(2).optional().openapi({
      example: "IN",
      description: "Two-letter country for phone numbers. Anything not usable falls back to IN; editable later.",
    }),
  })
  .openapi("RegisterRequest");

export const EmailOnlyBodySchema = z.strictObject({ email: EmailSchema }).openapi("EmailOnlyRequest");

export const VerifyEmailBodySchema = z.strictObject({ token: LinkTokenSchema }).openapi("VerifyEmailRequest");

export const ResetPasswordBodySchema = z
  .strictObject({ token: LinkTokenSchema, password: NewPasswordSchema })
  .openapi("ResetPasswordRequest");

export const CheckInboxResponseSchema = z
  .object({
    message: z.string().openapi({ example: "Check your inbox to continue." }),
  })
  .openapi("CheckInboxResponse");
