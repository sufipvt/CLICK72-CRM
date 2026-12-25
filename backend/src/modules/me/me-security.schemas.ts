import { z } from "@hono/zod-openapi";
import { PASSWORD_MAX_LENGTH } from "../../lib/password";
import { NewPasswordSchema } from "../auth/auth.schemas";

// Two-step login, step-up, password change and sessions (step 1.5, D-029).

export const TotpCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app.")
  .openapi({ example: "123456" });

const RecoveryCodeSchema = z
  .string()
  .trim()
  .min(1, "Enter a recovery code.")
  .max(32, "Enter a recovery code.")
  .openapi({ example: "k7m2p-x9q4a", description: "Case, spaces and the hyphen don't matter." });

const CurrentPasswordSchema = z
  .string()
  .min(1, "Enter your password.")
  .max(PASSWORD_MAX_LENGTH, `Use at most ${PASSWORD_MAX_LENGTH} characters for the password.`);

export const SecondFactorBodySchema = z
  .union([z.strictObject({ code: TotpCodeSchema }), z.strictObject({ recoveryCode: RecoveryCodeSchema })])
  .openapi("SecondFactorRequest", { description: "Either `code` or `recoveryCode`, not both." });

export const StepUpBodySchema = z
  .union([
    z.strictObject({ code: TotpCodeSchema }),
    z.strictObject({ recoveryCode: RecoveryCodeSchema }),
    z.strictObject({ password: CurrentPasswordSchema }),
  ])
  .openapi("StepUpRequest", {
    description: "Users with two-step login send `code` or `recoveryCode`; users without it send `password`.",
  });

export const RecoveryCodesLeftSchema = z
  .object({
    recoveryCodesLeft: z.number().int().nullable().openapi({
      description: "Recovery codes still unused after this one; null when an authenticator code was used.",
    }),
  })
  .openapi("RecoveryCodesLeft");

export const PasswordBodySchema = z.strictObject({ password: CurrentPasswordSchema }).openapi("MfaSetupRequest");

export const MfaSetupResponseSchema = z
  .object({
    otpauthUri: z.string().openapi({ description: "Show as a QR code. Holds the secret: shown once, never stored." }),
    secret: z.string().openapi({ example: "JBSWY3DPEHPK3PXP", description: "Base32 key for typing in by hand." }),
  })
  .openapi("MfaSetupResponse");

export const CodeBodySchema = z.strictObject({ code: TotpCodeSchema }).openapi("MfaEnableRequest");

export const RecoveryCodesSchema = z
  .object({
    recoveryCodes: z
      .array(z.string())
      .length(10)
      .openapi({
        example: ["k7m2p-x9q4a"],
        description: "10 single-use codes. Shown only in this response: ask the person to save them now.",
      }),
  })
  .openapi("RecoveryCodes");

export const PasswordChangeBodySchema = z
  .strictObject({ currentPassword: CurrentPasswordSchema, newPassword: NewPasswordSchema })
  .openapi("PasswordChangeRequest");

export const MePatchSchema = z
  .strictObject({
    name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters for your name."),
  })
  .openapi("MePatch");

export const SessionSchema = z
  .object({
    id: z.uuid(),
    createdAt: z.string().datetime(),
    lastSeenAt: z.string().datetime().openapi({ description: "Updated at most every 5 minutes." }),
    userAgent: z.string().nullable(),
    ip: z
      .string()
      .nullable()
      .openapi({ example: "203.0.113.x", description: "Only the network, never the full address." }),
    current: z.boolean().openapi({ description: "This browser." }),
  })
  .openapi("Session");

export const SessionListSchema = z
  .object({ items: z.array(SessionSchema), nextCursor: z.null().openapi({ description: "Always null: one page." }) })
  .openapi("SessionList");

export const SessionParamsSchema = z.object({ id: z.uuid().openapi({ param: { name: "id", in: "path" } }) });

export const SignedOutSchema = z
  .object({ signedOut: z.number().int().openapi({ description: "How many other sessions were ended." }) })
  .openapi("SignedOut");
