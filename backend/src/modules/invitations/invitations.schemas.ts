import { SYSTEM_ROLE_KEYS } from "@click72/shared";
import { z } from "@hono/zod-openapi";
import { paginatedResponseSchema } from "../../lib/pagination";
import { EmailSchema, LinkTokenSchema, NewPasswordSchema } from "../auth/auth.schemas";

export const InvitationSchema = z
  .object({
    id: z.uuid(),
    email: z.string(),
    role: z.enum(SYSTEM_ROLE_KEYS),
    team: z.object({ id: z.uuid(), name: z.string() }).nullable(),
    invitedByName: z.string().nullable(),
    expiresAt: z.string().datetime().openapi({ description: "Past this, the link no longer works: resend it." }),
  })
  .openapi("Invitation");

export type Invitation = z.infer<typeof InvitationSchema>;

export const InvitationListSchema = paginatedResponseSchema(InvitationSchema).openapi("InvitationList");

export const InvitationCreateSchema = z
  .strictObject({
    email: EmailSchema,
    roleKey: z.enum(SYSTEM_ROLE_KEYS).openapi({ description: "manager or salesperson; owner → 422 (D-028)." }),
    teamId: z.uuid().nullable().optional(),
  })
  .openapi("InvitationCreate");

export type InvitationCreate = z.infer<typeof InvitationCreateSchema>;

export const InvitationTokenBodySchema = z.strictObject({ token: LinkTokenSchema }).openapi("InvitationLookupRequest");

export const InvitationLookupSchema = z
  .object({
    businessName: z.string(),
    roleName: z.string(),
    email: z.string().openapi({ description: "The invited address. Accepting adds the business to this account." }),
    accountExists: z.boolean().openapi({
      description: "true: sign in as this email, then accept. false: accept with name + password.",
    }),
  })
  .openapi("InvitationLookup");

export const InvitationAcceptBodySchema = z
  .strictObject({
    token: LinkTokenSchema,
    name: z.string().trim().min(1, "Enter your name.").max(100, "Use at most 100 characters for your name.").optional(),
    password: NewPasswordSchema.optional(),
  })
  .openapi("InvitationAcceptRequest");

export type InvitationAccept = z.infer<typeof InvitationAcceptBodySchema>;

export const InvitationAcceptResponseSchema = z
  .object({
    tenantId: z.uuid().openapi({ description: "The business just joined: open /t/{tenantId}." }),
    newAccount: z.boolean().openapi({ description: "true: the account was created and the session cookie is set." }),
  })
  .openapi("InvitationAcceptResponse");
