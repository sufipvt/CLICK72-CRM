import { PERMISSIONS, SYSTEM_ROLE_KEYS } from "@click72/shared";
import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { db } from "../../lib/db";
import { errorResponses } from "../../lib/errors";
import { jsonContent as json, TenantParamsSchema } from "../../lib/route-schemas";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { tenantOf } from "../../middleware/tenant";

export const roleRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const RoleSchema = z
  .object({ key: z.enum(SYSTEM_ROLE_KEYS), name: z.string(), permissions: z.array(z.enum(PERMISSIONS)) })
  .openapi("Role");

const listRoute = createRoute({
  ...access.member(),
  method: "get",
  path: "/api/v1/t/{tenantId}/roles",
  tags: ["People"],
  summary: "Roles and what each may do",
  description: "Any active member. The three system roles (owner, manager, salesperson); no custom roles yet.",
  request: { params: TenantParamsSchema },
  responses: {
    200: { description: "Roles", content: json(z.object({ items: z.array(RoleSchema) }).openapi("RoleList")) },
    ...errorResponses(401, 403, 404, 503),
  },
});

roleRoutes.openapi(listRoute, async (c) => {
  const rows = await db.withTenant(tenantOf(c), (tx) =>
    tx.role.findMany({
      where: { tenantId: null, isSystem: true },
      select: { key: true, name: true, permissions: true },
    }),
  );
  const order = SYSTEM_ROLE_KEYS as readonly string[];
  const items = rows
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    .map((r) => ({ ...r, permissions: [...r.permissions].sort() })) as z.infer<typeof RoleSchema>[];
  return c.json({ items }, 200);
});
