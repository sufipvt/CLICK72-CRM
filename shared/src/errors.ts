import type { LeadStatus } from "./enums";

export const ERROR_CODES = [
  "INVALID_REQUEST",
  "UNAUTHENTICATED",
  "MFA_REQUIRED",
  "MFA_SETUP_REQUIRED",
  "FORBIDDEN",
  "TENANT_SUSPENDED",
  "TENANT_READ_ONLY",
  "PASSWORD_CHANGE_REQUIRED",
  "NOT_FOUND",
  "DUPLICATE_LEAD",
  "CONFLICT",
  "VERSION_CONFLICT",
  "PAYLOAD_TOO_LARGE",
  "VALIDATION_FAILED",
  "PLAN_LIMIT_REACHED",
  "RATE_LIMITED",
  "ACCOUNT_LOCKED",
  "INTERNAL_ERROR",
  "SERVICE_UNAVAILABLE",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ErrorField {
  path: string;
  message: string;
}

export interface DuplicateLeadSummary {
  id: string;
  leadNumber: number;
  displayNumber: string;
  customerName: string;
  status: LeadStatus;
  assigneeName: string | null;
}

export interface ErrorEnvelope {
  error: {
    code: ErrorCode;
    message: string;
    fields?: ErrorField[];
    existing?: DuplicateLeadSummary;
    requestId: string;
  };
}
