import { AUTO_ASSIGN_MODES, LEAD_SOURCE_STATUSES, LEAD_SOURCE_TYPES } from "@click72/shared";
import { z } from "@hono/zod-openapi";
import { paginatedResponseSchema } from "../../lib/pagination";

export const LeadSourceSchema = z
  .object({
    id: z.uuid(),
    name: z.string().openapi({ example: "Website" }),
    type: z.enum(LEAD_SOURCE_TYPES),
    status: z.enum(LEAD_SOURCE_STATUSES),
    autoAssignMode: z.enum(AUTO_ASSIGN_MODES).openapi({
      description:
        "none: leads stay unassigned. round_robin: across autoAssignTeamId. fixed_user: to autoAssignUserId.",
    }),
    autoAssignTeamId: z.uuid().nullable(),
    autoAssignUserId: z.uuid().nullable().openapi({ description: "A membership id (tenant_users.id), not a user id." }),
  })
  .openapi("LeadSource");

export type LeadSource = z.infer<typeof LeadSourceSchema>;

export const LeadSourceListSchema = paginatedResponseSchema(LeadSourceSchema).openapi("LeadSourceList");

const fields = {
  name: z.string().trim().min(1, "Enter a name for the source.").max(80, "Use at most 80 characters."),
  type: z.enum(LEAD_SOURCE_TYPES),
  status: z.enum(LEAD_SOURCE_STATUSES),
  autoAssignMode: z.enum(AUTO_ASSIGN_MODES),
  autoAssignTeamId: z.uuid().nullable(),
  autoAssignUserId: z.uuid().nullable(),
};

export const LeadSourceCreateSchema = z
  .strictObject({
    name: fields.name,
    type: fields.type,
    status: fields.status.optional(),
    autoAssignMode: fields.autoAssignMode.optional(),
    autoAssignTeamId: fields.autoAssignTeamId.optional(),
    autoAssignUserId: fields.autoAssignUserId.optional(),
  })
  .openapi("LeadSourceCreate");

export const LeadSourcePatchSchema = z.strictObject(fields).partial().openapi("LeadSourceUpdate");

export type LeadSourceCreate = z.infer<typeof LeadSourceCreateSchema>;
export type LeadSourcePatch = z.infer<typeof LeadSourcePatchSchema>;
