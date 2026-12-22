import { SYSTEM_ROLE_KEYS } from "@click72/shared";
import { z } from "@hono/zod-openapi";

export const MeMembershipSchema = z
  .object({
    tenantId: z.string().uuid(),
    tenantName: z.string().openapi({ example: "Demo Business" }),
    role: z.string().openapi({
      example: "owner",
      description: `Role key. System roles: ${SYSTEM_ROLE_KEYS.join(", ")}.`,
    }),
    permissions: z.array(z.string()).openapi({
      example: ["leads.read", "leads.create"],
      description: "Permission keys from shared/permissions.ts. Use them to show or hide UI; the API checks again.",
    }),
    timezone: z.string().openapi({ example: "Asia/Kolkata", description: "IANA timezone; show dates in it." }),
    country: z.string().length(2).openapi({ example: "IN", description: "Default country for phone numbers." }),
  })
  .openapi("MeMembership");

export const MeResponseSchema = z
  .object({
    user: z.object({
      id: z.string().uuid(),
      name: z.string(),
      email: z.string(),
      emailVerified: z.boolean().openapi({
        description: "false: signing in works, but the email is not confirmed yet (verification arrives in step 1.3).",
      }),
      mfaEnabled: z.boolean(),
    }),
    memberships: z.array(MeMembershipSchema).openapi({
      description:
        "Active memberships in businesses that are not closed, sorted by business name. Empty when the user " +
        "belongs to no business.",
    }),
  })
  .openapi("MeResponse");

export type MeResponse = z.infer<typeof MeResponseSchema>;
