import { LEAD_SOURCE_TYPES, LEAD_STATUSES } from "@click72/shared";
import { z } from "@hono/zod-openapi";
import { EmailSchema } from "../auth/auth.schemas";

export const LeadPhoneSchema = z
  .object({
    raw: z.string().openapi({ example: "98765 43210" }),
    e164: z.string().nullable().openapi({ example: "+919876543210" }),
    valid: z.boolean(),
  })
  .openapi("LeadPhone");

export const LeadAltPhoneSchema = z
  .object({
    raw: z.string(),
    e164: z.string().nullable(),
    valid: z.boolean(),
  })
  .nullable()
  .openapi("LeadAltPhone");

export const LeadSourceSummarySchema = z
  .object({
    id: z.uuid(),
    name: z.string().openapi({ example: "Manual" }),
    type: z.enum(LEAD_SOURCE_TYPES),
  })
  .openapi("LeadSourceSummary");

export const LeadAssigneeSchema = z
  .object({
    userId: z.uuid().openapi({ description: "The assignee's membership id (tenant_users.id), not users.id." }),
    name: z.string().openapi({ example: "Demo Salesperson One" }),
  })
  .openapi("LeadAssignee");

export const LeadSchema = z
  .object({
    id: z.uuid(),
    leadNumber: z.number().int().openapi({ example: 1 }),
    displayNumber: z.string().openapi({ example: "C72-LEAD-000001" }),
    customerName: z.string().openapi({ example: "Asha Rao" }),
    phone: LeadPhoneSchema,
    altPhone: LeadAltPhoneSchema,
    email: z.string().nullable().openapi({ example: "asha@example.com" }),
    city: z.string().nullable(),
    state: z.string().nullable(),
    interestedIn: z.string().nullable(),
    message: z.string().nullable(),
    source: LeadSourceSummarySchema,
    status: z.enum(LEAD_STATUSES),
    assignee: LeadAssigneeSchema.nullable(),
    possibleDuplicate: z.boolean(),
    duplicateOfLeadId: z.uuid().nullable(),
    enquiryCount: z.number().int(),
    lastEnquiryAt: z.string().datetime().nullable(),
    nextFollowUpAt: z.string().datetime().nullable(),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    version: z.number().int(),
    archivedAt: z.string().datetime().nullable(),
  })
  .openapi("Lead");

export type LeadDto = z.infer<typeof LeadSchema>;

export const LeadCreateBodySchema = z
  .strictObject({
    customerName: z
      .string()
      .trim()
      .min(1, "Enter the customer's name.")
      .max(120, "Use at most 120 characters.")
      .openapi({ example: "Asha Rao" }),
    phone: z
      .string()
      .trim()
      .min(1, "Enter a phone number.")
      .max(40, "Use at most 40 characters.")
      .openapi({ example: "+91 98765 43210" }),
    altPhone: z.string().trim().max(40, "Use at most 40 characters.").nullable().optional(),
    email: EmailSchema.nullable().optional(),
    city: z.string().trim().max(100, "Use at most 100 characters.").nullable().optional(),
    state: z.string().trim().max(100, "Use at most 100 characters.").nullable().optional(),
    interestedIn: z.string().trim().max(200, "Use at most 200 characters.").nullable().optional(),
    message: z.string().trim().max(5000, "Use at most 5,000 characters.").nullable().optional(),
    sourceId: z.uuid("Choose a lead source."),
    force: z
      .boolean()
      .optional()
      .openapi({ description: "Requires lead.create_despite_duplicate. Creates a new lead even if phone matches." }),
  })
  .openapi("LeadCreateRequest");

export type LeadCreateBody = z.infer<typeof LeadCreateBodySchema>;
