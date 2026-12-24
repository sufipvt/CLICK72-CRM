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
import { TeamCreateSchema, TeamListSchema, TeamMembersPutSchema, TeamPatchSchema, TeamSchema } from "./teams.schemas";
import { createTeam, listTeams, renameTeam, replaceTeamMembers } from "./teams.service";

export const teamRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const listRoute = createRoute({
  ...access.member(),
  method: "get",
  path: "/api/v1/t/{tenantId}/teams",
  tags: ["People"],
  summary: "Teams",
  description:
    "Any active member: team names and sizes only (who is in a team comes from GET /members?teamId=, scoped). " +
    "Sorted by name. nextCursor is always null.",
  request: { params: TenantParamsSchema },
  responses: { 200: { description: "Teams", content: json(TeamListSchema) }, ...errorResponses(401, 403, 404, 503) },
});

const createRouteDef = createRoute({
  ...access.permission("team.manage"),
  method: "post",
  path: "/api/v1/t/{tenantId}/teams",
  tags: ["People"],
  summary: "Add a team",
  description: "Needs team.manage. Accepts Idempotency-Key. Same name (any case) → 409 CONFLICT.",
  request: {
    params: TenantParamsSchema,
    headers: IdempotencyHeaderSchema,
    body: { required: true, content: json(TeamCreateSchema) },
  },
  responses: {
    201: { description: "Created", content: json(TeamSchema) },
    200: { description: "Repeat of an earlier request with the same Idempotency-Key", content: json(TeamSchema) },
    ...errorResponses(400, 401, 403, 404, 409, 422, 503),
  },
});

const patchRoute = createRoute({
  ...access.permission("team.manage"),
  method: "patch",
  path: "/api/v1/t/{tenantId}/teams/{id}",
  tags: ["People"],
  summary: "Rename a team",
  description: "Needs team.manage. Same name as another team (any case) → 409 CONFLICT.",
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(TeamPatchSchema) } },
  responses: {
    200: { description: "Renamed", content: json(TeamSchema) },
    ...errorResponses(401, 403, 404, 409, 422, 503),
  },
});

const putMembersRoute = createRoute({
  ...access.permission("team.manage"),
  method: "put",
  path: "/api/v1/t/{tenantId}/teams/{id}/members",
  tags: ["People"],
  summary: "Set who is in a team",
  description:
    "Needs team.manage. Replaces the whole list in one transaction. Each membershipId must be an active member " +
    "of this business, listed once; otherwise 422 with fields (members.<i>.membershipId). isManager marks the " +
    "team's managers.",
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(TeamMembersPutSchema) } },
  responses: {
    200: { description: "Updated", content: json(TeamSchema) },
    ...errorResponses(401, 403, 404, 422, 503),
  },
});

teamRoutes.openapi(listRoute, async (c) => c.json({ items: await listTeams(tenantOf(c)), nextCursor: null }, 200));

teamRoutes.openapi(createRouteDef, async (c) => {
  const key = parseIdempotencyKeyHeader(c.req.header("Idempotency-Key"));
  const result = await createTeam(tenantOf(c), c.req.valid("json").name, key, requestMeta(c, c.get("requestId")));
  return result.status === 201 ? c.json(result.body, 201) : c.json(result.body, 200);
});

teamRoutes.openapi(patchRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await renameTeam(tenantOf(c), c.req.valid("param").id, c.req.valid("json").name, meta), 200);
});

teamRoutes.openapi(putMembersRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await replaceTeamMembers(tenantOf(c), c.req.valid("param").id, c.req.valid("json"), meta), 200);
});
