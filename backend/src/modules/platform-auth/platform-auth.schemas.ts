import { z } from "@hono/zod-openapi";
import { TotpCodeSchema } from "../me/me-security.schemas";

export const StaffLoginResponseSchema = z
  .object({ mfaRequired: z.literal(true).openapi({ description: "Always true: every staff sign-in needs a code." }) })
  .openapi("StaffLoginResponse");

export const StaffCodeBodySchema = z.strictObject({ code: TotpCodeSchema }).openapi("StaffCodeRequest");

export const StaffMeSchema = z
  .object({
    id: z.uuid(),
    email: z.string().openapi({ example: "staff@click72.test" }),
    name: z.string().openapi({ example: "Demo Staff" }),
    role: z.enum(["superadmin", "support", "billing_ops"]),
  })
  .openapi("StaffMe");
