import { SYSTEM_ROLE_KEYS, TENANT_USER_STATUSES } from "@click72/shared";
import { z } from "@hono/zod-openapi";
import { PaginationQuerySchema, paginatedResponseSchema } from "../../lib/pagination";

export const MemberSchema = z
  .object({
    membershipId: z
      .uuid()
      .openapi({ description: "tenant_users.id: the id in /members/{id}, leads and lead sources." }),
    userId: z.uuid(),
    name: z.string(),
    email: z.string(),
    displayName: z.string().nullable(),
    phone: z.string().nullable(),
    role: z.enum(SYSTEM_ROLE_KEYS),
    status: z.enum(TENANT_USER_STATUSES),
    teams: z.array(z.object({ id: z.uuid(), name: z.string(), isManager: z.boolean() })),
    joinedAt: z.string().datetime().nullable(),
  })
  .openapi("Member");

export type Member = z.infer<typeof MemberSchema>;

export const MemberListSchema = paginatedResponseSchema(MemberSchema).openapi("MemberList");

export const MemberListQuerySchema = PaginationQuerySchema.extend({
  role: z.enum(SYSTEM_ROLE_KEYS).optional(),
  status: z.enum(TENANT_USER_STATUSES).optional(),
  teamId: z.uuid().optional(),
});

export type MemberListQuery = z.infer<typeof MemberListQuerySchema>;

export const MemberPatchSchema = z
  .strictObject({
    roleKey: z.enum(SYSTEM_ROLE_KEYS).optional().openapi({ description: "owner can't be given here (D-028)." }),
    teamIds: z
      .array(z.uuid())
      .max(50)
      .optional()
      .openapi({ description: "The member's teams after this call. Manager flags on teams they stay in are kept." }),
  })
  .openapi("MemberUpdate");

export type MemberPatch = z.infer<typeof MemberPatchSchema>;

export const DeactivateBodySchema = z
  .strictObject({
    handoverUserId: z
      .uuid()
      .nullable()
      .openapi({ description: "Who gets their open leads and follow-ups (Phase 3). Not used yet: send null." }),
  })
  .openapi("MemberDeactivate");
