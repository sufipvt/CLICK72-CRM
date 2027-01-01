export interface ApiErrorField {
  path: string;
  message: string;
}

export interface ApiErrorEnvelope {
  error: {
    code: string;
    message: string;
    fields?: ApiErrorField[];
    requestId?: string;
  };
}

export interface ParsedApiError {
  code?: string;
  message: string;
  fields: Record<string, string>;
  fieldList: ApiErrorField[];
  requestId?: string;
  status?: number;
  retryAfterSeconds?: number;
}

const DEFAULT_ERROR_MESSAGE = "Something went wrong. Please try again.";

export class ApiHttpError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly parsed: ParsedApiError;

  constructor(status: number, body: unknown, retryAfterSeconds?: number) {
    const parsed = parseApiError(body, status, retryAfterSeconds);
    super(parsed.message);
    this.name = "ApiHttpError";
    this.status = status;
    this.body = body;
    this.parsed = parsed;
  }
}

export function parseApiError(input: unknown, status?: number, retryAfterSeconds?: number): ParsedApiError {
  if (input instanceof ApiHttpError) {
    return input.parsed;
  }

  // Only the API's envelope counts. Any other thrown value (a JavaScript Error from our own code,
  // a network TypeError) falls through to the generic message, so code errors never reach the user.
  const envelope =
    typeof input === "object" && input !== null && "error" in input ? (input as { error?: unknown }).error : undefined;

  if (typeof envelope === "object" && envelope !== null) {
    const raw = envelope as {
      code?: unknown;
      message?: unknown;
      fields?: unknown;
      requestId?: unknown;
    };

    if (typeof raw.message === "string" && raw.message.trim().length > 0) {
      const fieldList: ApiErrorField[] = Array.isArray(raw.fields)
        ? raw.fields.filter(
            (item): item is ApiErrorField =>
              typeof item === "object" &&
              item !== null &&
              typeof (item as ApiErrorField).path === "string" &&
              typeof (item as ApiErrorField).message === "string",
          )
        : [];

      const fields: Record<string, string> = {};
      for (const field of fieldList) {
        if (!fields[field.path]) {
          fields[field.path] = field.message;
        }
      }

      return {
        code: typeof raw.code === "string" ? raw.code : undefined,
        message: raw.message,
        fields,
        fieldList,
        requestId: typeof raw.requestId === "string" ? raw.requestId : undefined,
        status,
        retryAfterSeconds,
      };
    }
  }

  return {
    message: DEFAULT_ERROR_MESSAGE,
    fields: {},
    fieldList: [],
    status,
    retryAfterSeconds,
  };
}
