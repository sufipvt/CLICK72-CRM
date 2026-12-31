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
import { LeadCreateBodySchema, LeadSchema } from "./leads.schemas";
import { createLead, getLead } from "./leads.service";

export const leadRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const ETAG_HEADERS = {
  ETag: {
    schema: { type: "string" as const, example: '"1"' },
    description: "Quoted record version for If-Match concurrency checks.",
  },
};

const createLeadRoute = createRoute({
  ...access.permission("lead.create"),
  method: "post",
  path: "/api/v1/t/{tenantId}/leads",
  tags: ["Leads"],
  summary: "Add a lead",
  description:
    "Needs lead.create. Normalises phones via the business defaultCountry, assigns the next per-business leadNumber, " +
    "checks non-archived phone duplicates (409 DUPLICATE_LEAD unless force: true with lead.create_despite_duplicate), " +
    "and auto-assigns salesperson-created leads to themselves (owner/manager leads start unassigned). Accepts Idempotency-Key.",
  request: {
    params: TenantParamsSchema,
    headers: IdempotencyHeaderSchema,
    body: { required: true, content: json(LeadCreateBodySchema) },
  },
  responses: {
    201: { description: "Lead created", headers: ETAG_HEADERS, content: json(LeadSchema) },
    200: {
      description: "Replay of an earlier request with the same Idempotency-Key",
      headers: ETAG_HEADERS,
      content: json(LeadSchema),
    },
    ...errorResponses(400, 401, 403, 404, 409, 422, 429, 503),
  },
});

const getLeadRoute = createRoute({
  ...access.permission("lead.view"),
  method: "get",
  path: "/api/v1/t/{tenantId}/leads/{id}",
  tags: ["Leads"],
  summary: "Open one lead",
  description:
    "Needs lead.view. Scope (D-032): owner sees all (including archived via lead.restore); manager sees leads " +
    "assigned to members of teams they manage plus unassigned leads; salesperson sees only leads assigned to them. " +
    "Out-of-scope or archived leads answer 404.",
  request: { params: TenantItemParamsSchema },
  responses: {
    200: { description: "Lead details", headers: ETAG_HEADERS, content: json(LeadSchema) },
    ...errorResponses(401, 403, 404, 429, 503),
  },
});

leadRoutes.openapi(createLeadRoute, async (c) => {
  const key = parseIdempotencyKeyHeader(c.req.header("Idempotency-Key"));
  const result = await createLead(tenantOf(c), c.req.valid("json"), key, requestMeta(c, c.get("requestId")));
  c.header("ETag", `"${result.body.version}"`);
  return result.status === 201 ? c.json(result.body, 201) : c.json(result.body, 200);
});

leadRoutes.openapi(getLeadRoute, async (c) => {
  const lead = await getLead(tenantOf(c), c.req.valid("param").id);
  c.header("ETag", `"${lead.version}"`);
  return c.json(lead, 200);
});
