import type { Hook } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { AppError, type ErrorField } from "../lib/errors";
import { logger } from "../lib/logger";
import { uuidv7 } from "../lib/time";
import type { AppVariables } from "./request-id";

function getRequestId(c: Context<{ Variables: AppVariables }>): string {
  return c.get("requestId") ?? uuidv7();
}

export const zodValidationHook: Hook<unknown, { Variables: AppVariables }, string, Response | undefined> = (
  result,
  c,
) => {
  if (result.success) return undefined;

  const fields: ErrorField[] = result.error.issues.map((issue) => ({
    path: issue.path.map(String).join(".") || "(root)",
    message: issue.message,
  }));

  const count = fields.length;
  const err = AppError.invalid(
    count === 1 ? "Please fix 1 validation error." : `Please fix ${count} validation errors.`,
    fields,
  );
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  return c.json(
    {
      error: {
        code: err.code,
        message: err.message,
        fields: err.fields,
        requestId,
      },
    },
    422,
  );
};

export function handleError(err: unknown, c: Context<{ Variables: AppVariables }>): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);

  if (err instanceof AppError) {
    if (err.headers) {
      for (const [key, value] of Object.entries(err.headers)) {
        c.header(key, value);
      }
    }
    if (err.status >= 500) {
      logger.error({ err, requestId, code: err.code }, err.message);
    }
    return c.json(
      {
        error: {
          code: err.code,
          message: err.message,
          ...(err.fields ? { fields: err.fields } : {}),
          ...(err.existing !== undefined ? { existing: err.existing } : {}),
          requestId,
        },
      },
      err.status as ContentfulStatusCode,
    );
  }

  logger.error({ err, requestId }, "Unhandled application error");
  return c.json(
    {
      error: {
        code: "INTERNAL_ERROR" as const,
        message: "Something went wrong on our side. Please try again.",
        requestId,
      },
    },
    500,
  );
}

export function handleNotFound(c: Context<{ Variables: AppVariables }>): Response {
  const requestId = getRequestId(c);
  c.header("X-Request-Id", requestId);
  return c.json(
    {
      error: {
        code: "NOT_FOUND" as const,
        message: "The requested endpoint was not found.",
        requestId,
      },
    },
    404,
  );
}
