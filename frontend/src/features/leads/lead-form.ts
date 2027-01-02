import { z } from "zod";
import type { LeadCreateRequest } from "@/features/leads/leads-api";

// Form schema and payload mapping for the add-lead page (limits from docs/handoff/2.1-add-lead.md).
export const MESSAGE_MAX = 5000;

export const leadFormSchema = z.object({
  customerName: z.string().trim().min(1, "Enter the customer's name.").max(120, "Use at most 120 characters."),
  phone: z.string().trim().min(1, "Enter a phone number.").max(40, "Use at most 40 characters."),
  altPhone: z.string().trim().max(40, "Use at most 40 characters."),
  email: z
    .string()
    .trim()
    .max(254, "Use at most 254 characters.")
    .refine((val) => val === "" || z.string().email().safeParse(val).success, "Enter a valid email address."),
  city: z.string().trim().max(100, "Use at most 100 characters."),
  state: z.string().trim().max(100, "Use at most 100 characters."),
  interestedIn: z.string().trim().max(200, "Use at most 200 characters."),
  message: z.string().trim().max(MESSAGE_MAX, "Use at most 5,000 characters."),
  sourceId: z.string().min(1, "Choose a lead source."),
});

export type LeadFormValues = z.infer<typeof leadFormSchema>;
export type LeadFormFieldName = keyof LeadFormValues;

export const KNOWN_FIELDS = new Set<LeadFormFieldName>([
  "customerName",
  "phone",
  "altPhone",
  "email",
  "city",
  "state",
  "interestedIn",
  "message",
  "sourceId",
]);

function optionalValue(raw: string): string | null {
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function buildLeadPayload(values: LeadFormValues, force = false): LeadCreateRequest {
  return {
    customerName: values.customerName.trim(),
    phone: values.phone.trim(),
    altPhone: optionalValue(values.altPhone),
    email: optionalValue(values.email),
    city: optionalValue(values.city),
    state: optionalValue(values.state),
    interestedIn: optionalValue(values.interestedIn),
    message: optionalValue(values.message),
    sourceId: values.sourceId,
    ...(force ? { force: true } : {}),
  };
}
