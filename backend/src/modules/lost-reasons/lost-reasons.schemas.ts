import { z } from "@hono/zod-openapi";
import { paginatedResponseSchema } from "../../lib/pagination";

export const LostReasonSchema = z
  .object({
    id: z.uuid(),
    label: z.string().openapi({ example: "Budget issue" }),
    requiresNote: z.boolean().openapi({ description: "Marking a lead Lost with this reason needs a note." }),
    isActive: z.boolean().openapi({ description: "Inactive reasons stay on old leads but are not offered any more." }),
    sortOrder: z.number().int(),
    isSystemKey: z.enum(["duplicate", "invalid_enquiry"]).nullable().openapi({
      description:
        "Set on the reasons the conversion rate leaves out. They can be renamed and reordered, never turned off.",
    }),
  })
  .openapi("LostReason");

export type LostReason = z.infer<typeof LostReasonSchema>;

export const LostReasonListSchema = paginatedResponseSchema(LostReasonSchema).openapi("LostReasonList");

const label = z.string().trim().min(1, "Enter a name for the reason.").max(80, "Use at most 80 characters.");
const sortOrder = z.number().int().min(0).max(10_000);

export const LostReasonCreateSchema = z
  .strictObject({ label, requiresNote: z.boolean().optional(), sortOrder: sortOrder.optional() })
  .openapi("LostReasonCreate");

export const LostReasonPatchSchema = z
  .strictObject({
    label: label.optional(),
    requiresNote: z.boolean().optional(),
    isActive: z.boolean().optional(),
    sortOrder: sortOrder.optional(),
  })
  .openapi("LostReasonUpdate");

export type LostReasonCreate = z.infer<typeof LostReasonCreateSchema>;
export type LostReasonPatch = z.infer<typeof LostReasonPatchSchema>;
