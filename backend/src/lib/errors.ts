import { LEAD_STATUSES } from "@click72/shared/enums";
import { type DuplicateLeadSummary, ERROR_CODES, type ErrorCode, type ErrorField } from "@click72/shared/errors";
import { z } from "@hono/zod-openapi";

export type { DuplicateLeadSummary, ErrorCode, ErrorField };

export const ErrorFieldSchema = z
  .object({
    path: z.string().openapi({ example: "phone", description: "Field path that failed validation" }),
    message: z
      .string()
      .openapi({ example: "Enter a valid mobile number.", description: "User-friendly validation message" }),
  })
  .openapi("ErrorField");

export const DuplicateLeadSummarySchema = z
  .object({
    id: z.uuid(),
    leadNumber: z.number().int(),
    displayNumber: z.string().openapi({ example: "C72-LEAD-000001" }),
    customerName: z.string(),
    status: z.enum(LEAD_STATUSES),
    assigneeName: z.string().nullable(),
  })
  .openapi("DuplicateLeadSummary", {
    description: "Returned inside 409 DUPLICATE_LEAD errors only when the existing lead is in the caller's scope.",
  });

export const ErrorEnvelopeSchema = z
  .object({
    error: z.object({
      code: z.enum(ERROR_CODES).openapi({ example: "VALIDATION_FAILED" }),
      message: z.string().openapi({ example: "Please fix 1 thing below." }),
      fields: z.array(ErrorFieldSchema).optional(),
      existing: DuplicateLeadSummarySchema.optional(),
      requestId: z.string().openapi({ example: "0193a000-0000-7000-8000-000000000001" }),
    }),
  })
  .openapi("ErrorEnvelope");

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly fields?: ErrorField[];
  readonly existing?: DuplicateLeadSummary;
  readonly headers?: Record<string, string>;

  constructor(
    status: number,
    code: ErrorCode,
    message: string,
    options?: {
      fields?: ErrorField[];
      existing?: DuplicateLeadSummary;
      headers?: Record<string, string>;
      cause?: unknown;
    },
  ) {
    super(message, { cause: options?.cause });
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.fields = options?.fields;
    this.existing = options?.existing;
    this.headers = options?.headers;
  }

  static invalidRequest(message = "The request could not be understood."): AppError {
    return new AppError(400, "INVALID_REQUEST", message);
  }

  static unauthenticated(message = "Please sign in to continue."): AppError {
    return new AppError(401, "UNAUTHENTICATED", message);
  }

  static mfaRequired(message = "Enter your two-factor authentication code to continue."): AppError {
    return new AppError(401, "MFA_REQUIRED", message);
  }

  /**
   * A step-up route (D-029): the session is signed in but must prove itself again. `fields[0].path` is
   * "stepUp", which is how the frontend tells this apart from the code screen after login.
   */
  static stepUpRequired(message = "Confirm it's you to continue."): AppError {
    return new AppError(401, "MFA_REQUIRED", message, { fields: [{ path: "stepUp", message }] });
  }

  static mfaSetupRequired(
    message = "This business requires two-step login. Turn it on in your account settings to continue.",
  ): AppError {
    return new AppError(403, "MFA_SETUP_REQUIRED", message);
  }

  static forbidden(message = "You do not have permission to perform this action."): AppError {
    return new AppError(403, "FORBIDDEN", message);
  }

  static tenantSuspended(message = "This business workspace is currently suspended."): AppError {
    return new AppError(403, "TENANT_SUSPENDED", message);
  }

  static tenantReadOnly(message = "This business workspace is in read-only mode."): AppError {
    return new AppError(403, "TENANT_READ_ONLY", message);
  }

  static passwordChangeRequired(message = "You must set a new password before continuing."): AppError {
    return new AppError(403, "PASSWORD_CHANGE_REQUIRED", message);
  }

  static notFound(message = "The requested resource was not found."): AppError {
    return new AppError(404, "NOT_FOUND", message);
  }

  static duplicateLead(
    message = "A lead with this phone number already exists.",
    existing?: DuplicateLeadSummary,
  ): AppError {
    return new AppError(409, "DUPLICATE_LEAD", message, existing ? { existing } : undefined);
  }

  static conflict(message = "This action conflicts with the current state."): AppError {
    return new AppError(409, "CONFLICT", message);
  }

  static versionConflict(message = "This record was updated by someone else. Refresh and try again."): AppError {
    return new AppError(409, "VERSION_CONFLICT", message);
  }

  static payloadTooLarge(message = "The request payload is too large."): AppError {
    return new AppError(413, "PAYLOAD_TOO_LARGE", message);
  }

  static invalid(message: string, fields?: ErrorField[]): AppError {
    return new AppError(422, "VALIDATION_FAILED", message, { fields });
  }

  static planLimitReached(message = "You have reached your current plan limit."): AppError {
    return new AppError(422, "PLAN_LIMIT_REACHED", message);
  }

  static rateLimited(retryAfterSeconds: number, message = "Too many requests. Please slow down."): AppError {
    return new AppError(429, "RATE_LIMITED", message, {
      headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    });
  }

  static accountLocked(retryAfterSeconds: number, message = "Too many failed attempts. Try again later."): AppError {
    return new AppError(429, "ACCOUNT_LOCKED", message, {
      headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterSeconds))) },
    });
  }

  static internal(message = "Something went wrong on our side. Please try again.", cause?: unknown): AppError {
    return new AppError(500, "INTERNAL_ERROR", message, { cause });
  }

  static serviceUnavailable(message = "Service temporarily unavailable. Please try again shortly."): AppError {
    return new AppError(503, "SERVICE_UNAVAILABLE", message);
  }
}

const ERROR_DESCRIPTIONS: Record<number, string> = {
  400: "Bad request",
  401: "Authentication required",
  403: "Permission denied or CSRF failure",
  404: "Resource not found",
  409: "Conflict or duplicate",
  413: "Payload too large",
  422: "Validation failed",
  429: "Rate limited",
  500: "Internal error",
  503: "Service unavailable",
};

export function errorResponses(...statuses: number[]) {
  const entries: Record<
    number,
    {
      description: string;
      content: { "application/json": { schema: typeof ErrorEnvelopeSchema } };
    }
  > = {};

  for (const status of statuses) {
    entries[status] = {
      description: ERROR_DESCRIPTIONS[status] ?? "Error response",
      content: {
        "application/json": {
          schema: ErrorEnvelopeSchema,
        },
      },
    };
  }

  return entries;
}
