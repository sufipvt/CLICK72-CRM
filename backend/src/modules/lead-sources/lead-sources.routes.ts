import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { errorResponses } from "../../lib/errors";
import { parseIdempotencyKeyHeader } from "../../lib/idempotency";
import {
  IdempotencyHeaderSchema,
  jsonContent as json,
  TenantItemParamsSchema,
  TenantParamsSchema,
} from "../../lib/route-schemas";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { tenantOf } from "../../middleware/tenant";
import { requestMeta } from "../auth/session.service";
import {
  LeadSourceCreateSchema,
  LeadSourceListSchema,
  LeadSourcePatchSchema,
  LeadSourceSchema,
} from "./lead-sources.schemas";
import { createLeadSource, listLeadSources, updateLeadSource } from "./lead-sources.service";

export const leadSourceRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const AUTO_ASSIGN_RULES =
  "round_robin needs autoAssignTeamId (a team of this business); fixed_user needs autoAssignUserId (an active " +
  "member's membership id); none clears both. Otherwise 422. Same name (any case) → 409 CONFLICT.";

const listRoute = createRoute({
  ...access.member(),
  method: "get",
  path: "/api/v1/t/{tenantId}/lead-sources",
  tags: ["Business settings"],
  summary: "Lead sources",
  description: "Any active member. Sorted by name. nextCursor is always null (short list).",
  request: { params: TenantParamsSchema },
  responses: {
    200: { description: "Lead sources", content: json(LeadSourceListSchema) },
    ...errorResponses(401, 403, 404, 503),
  },
});

const createRouteDef = createRoute({
  ...access.permission("settings.manage"),
  method: "post",
  path: "/api/v1/t/{tenantId}/lead-sources",
  tags: ["Business settings"],
  summary: "Add a lead source",
  description: `Needs settings.manage. Accepts Idempotency-Key. ${AUTO_ASSIGN_RULES}`,
  request: {
    params: TenantParamsSchema,
    headers: IdempotencyHeaderSchema,
    body: { required: true, content: json(LeadSourceCreateSchema) },
  },
  responses: {
    201: { description: "Created", content: json(LeadSourceSchema) },
    200: { description: "Repeat of an earlier request with the same Idempotency-Key", content: json(LeadSourceSchema) },
    ...errorResponses(400, 401, 403, 404, 409, 422, 503),
  },
});

const patchRoute = createRoute({
  ...access.permission("settings.manage"),
  method: "patch",
  path: "/api/v1/t/{tenantId}/lead-sources/{id}",
  tags: ["Business settings"],
  summary: "Change a lead source",
  description: `Needs settings.manage. There is no delete: set status inactive. ${AUTO_ASSIGN_RULES}`,
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(LeadSourcePatchSchema) } },
  responses: {
    200: { description: "Updated", content: json(LeadSourceSchema) },
    ...errorResponses(401, 403, 404, 409, 422, 503),
  },
});

leadSourceRoutes.openapi(listRoute, async (c) => {
  return c.json({ items: await listLeadSources(tenantOf(c)), nextCursor: null }, 200);
});

leadSourceRoutes.openapi(createRouteDef, async (c) => {
  const key = parseIdempotencyKeyHeader(c.req.header("Idempotency-Key"));
  const result = await createLeadSource(tenantOf(c), c.req.valid("json"), key, requestMeta(c, c.get("requestId")));
  return result.status === 201 ? c.json(result.body, 201) : c.json(result.body, 200);
});

leadSourceRoutes.openapi(patchRoute, async (c) => {
  const { id } = c.req.valid("param");
  return c.json(await updateLeadSource(tenantOf(c), id, c.req.valid("json"), requestMeta(c, c.get("requestId"))), 200);
});
