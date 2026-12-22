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
