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
  LostReasonCreateSchema,
  LostReasonListSchema,
  LostReasonPatchSchema,
  LostReasonSchema,
} from "./lost-reasons.schemas";
import { createLostReason, listLostReasons, updateLostReason } from "./lost-reasons.service";

export const lostReasonRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const listRoute = createRoute({
  ...access.member(),
  method: "get",
  path: "/api/v1/t/{tenantId}/lost-reasons",
  tags: ["Business settings"],
  summary: "Lost reasons",
  description: "Any active member. Active and inactive reasons, by sortOrder. nextCursor is always null (short list).",
  request: { params: TenantParamsSchema },
  responses: {
    200: { description: "Lost reasons", content: json(LostReasonListSchema) },
    ...errorResponses(401, 403, 404, 503),
  },
});

const createRouteDef = createRoute({
  ...access.permission("settings.manage"),
  method: "post",
  path: "/api/v1/t/{tenantId}/lost-reasons",
  tags: ["Business settings"],
  summary: "Add a lost reason",
  description:
    "Needs settings.manage. sortOrder defaults to the end of the list. Same name (any case) → 409 CONFLICT. " +
    "Accepts Idempotency-Key.",
  request: {
    params: TenantParamsSchema,
    headers: IdempotencyHeaderSchema,
    body: { required: true, content: json(LostReasonCreateSchema) },
  },
  responses: {
    201: { description: "Created", content: json(LostReasonSchema) },
    200: { description: "Repeat of an earlier request with the same Idempotency-Key", content: json(LostReasonSchema) },
    ...errorResponses(400, 401, 403, 404, 409, 422, 503),
  },
});

const patchRoute = createRoute({
  ...access.permission("settings.manage"),
  method: "patch",
  path: "/api/v1/t/{tenantId}/lost-reasons/{id}",
  tags: ["Business settings"],
  summary: "Change a lost reason",
  description:
    "Needs settings.manage. There is no delete: set isActive false. Reasons with isSystemKey can be renamed and " +
    "reordered but not turned off (422). Same name → 409 CONFLICT.",
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(LostReasonPatchSchema) } },
  responses: {
    200: { description: "Updated", content: json(LostReasonSchema) },
    ...errorResponses(401, 403, 404, 409, 422, 503),
  },
});

lostReasonRoutes.openapi(listRoute, async (c) => {
  return c.json({ items: await listLostReasons(tenantOf(c)), nextCursor: null }, 200);
});

lostReasonRoutes.openapi(createRouteDef, async (c) => {
  const key = parseIdempotencyKeyHeader(c.req.header("Idempotency-Key"));
  const result = await createLostReason(tenantOf(c), c.req.valid("json"), key, requestMeta(c, c.get("requestId")));
  return result.status === 201 ? c.json(result.body, 201) : c.json(result.body, 200);
});

lostReasonRoutes.openapi(patchRoute, async (c) => {
  const { id } = c.req.valid("param");
  return c.json(await updateLostReason(tenantOf(c), id, c.req.valid("json"), requestMeta(c, c.get("requestId"))), 200);
});
