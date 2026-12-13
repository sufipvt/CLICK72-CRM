import { PAGINATION_DEFAULT_LIMIT, PAGINATION_MAX_LIMIT } from "@click72/shared/limits";
import { z } from "@hono/zod-openapi";
import { AppError } from "./errors";

export const PaginationQuerySchema = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(PAGINATION_MAX_LIMIT)
    .default(PAGINATION_DEFAULT_LIMIT)
    .openapi({ example: PAGINATION_DEFAULT_LIMIT, description: "Page size (1–100)" }),
  cursor: z.string().min(1).optional().openapi({ description: "Opaque pagination cursor" }),
});

export function paginatedResponseSchema<T extends z.ZodTypeAny>(itemSchema: T) {
  return z.object({
    items: z.array(itemSchema),
    nextCursor: z.string().nullable(),
  });
}

export function encodeCursor(payload: Record<string, string | number>): string {
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

export function decodeCursor<T extends Record<string, unknown>>(cursor: string): T {
  try {
    const raw = Buffer.from(cursor, "base64url").toString("utf8");
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("Invalid cursor shape");
    }
    return parsed as T;
  } catch {
    throw AppError.invalidRequest("Invalid pagination cursor.");
  }
}
