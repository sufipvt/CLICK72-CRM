import { z } from "@hono/zod-openapi";

/** `{tenantId}` in every business route. requireTenant checks it before this runs (unknown → 404). */
export const TenantParamsSchema = z.object({
  tenantId: z
    .uuid()
    .openapi({ param: { name: "tenantId", in: "path" }, example: "019b0000-0000-7000-8001-000100000001" }),
});

/** `{tenantId}/…/{id}` for one record of the business. */
export const TenantItemParamsSchema = TenantParamsSchema.extend({
  id: z.uuid().openapi({ param: { name: "id", in: "path" } }),
});

/** Creates accept Idempotency-Key (D-009). Lowercase because Hono reads headers lowercased; HTTP ignores case. */
export const IdempotencyHeaderSchema = z.object({
  "idempotency-key": z
    .string()
    .optional()
    .openapi({
      param: { in: "header" },
      description: "8–100 characters [A-Za-z0-9_-]. A repeat returns the first result with 200 instead of 201.",
    }),
});

export const jsonContent = <T extends z.ZodTypeAny>(schema: T) => ({ "application/json": { schema } });
