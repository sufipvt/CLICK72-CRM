import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { errorResponses } from "../../lib/errors";
import { jsonContent as json, TenantItemParamsSchema, TenantParamsSchema } from "../../lib/route-schemas";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { tenantOf } from "../../middleware/tenant";
import { requestMeta } from "../auth/session.service";
import {
  DeactivateBodySchema,
  MemberListQuerySchema,
  MemberListSchema,
  MemberPatchSchema,
  MemberSchema,
} from "./members.schemas";
import { deactivateMember, getMember, listMembers, reactivateMember, updateMember } from "./members.service";

export const memberRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const SCOPE =
  "Scope (D-028): an owner sees every member; a manager sees members of the teams they manage, plus themselves. " +
  "A member outside the caller's scope reads as 404.";

const listRoute = createRoute({
  ...access.permission("user.view"),
  method: "get",
  path: "/api/v1/t/{tenantId}/members",
  tags: ["People"],
  summary: "Members of the business",
  description: `Needs user.view. ${SCOPE} Oldest first. Filters: role, status, teamId. limit ≤ 100, cursor from nextCursor.`,
  request: { params: TenantParamsSchema, query: MemberListQuerySchema },
  responses: {
    200: { description: "Members", content: json(MemberListSchema) },
    ...errorResponses(400, 401, 403, 404, 503),
  },
});

const getRoute = createRoute({
  ...access.permission("user.view"),
  method: "get",
  path: "/api/v1/t/{tenantId}/members/{id}",
  tags: ["People"],
  summary: "One member",
  description: `Needs user.view. {id} is the membership id. ${SCOPE}`,
  request: { params: TenantItemParamsSchema },
  responses: {
    200: { description: "The member", content: json(MemberSchema) },
    ...errorResponses(401, 403, 404, 503),
  },
});

const STEP_UP =
  'Step-up (D-029): without a proof in the last 5 minutes → 401 MFA_REQUIRED with fields[0].path "stepUp"; ' +
  "call POST /api/v1/me/step-up and retry.";

const patchRoute = createRoute({
  ...access.permission("user.change_role", { stepUp: true }),
  method: "patch",
  path: "/api/v1/t/{tenantId}/members/{id}",
  tags: ["People"],
  summary: "Change a member's role or teams",
  description:
    "Needs user.change_role. roleKey: manager or salesperson (owner can't be given here → 422). Changing your " +
    "own role → 403. Demoting the last active owner → 409 CONFLICT. teamIds replaces the member's teams " +
    "(teams of this business, active members only → else 422); manager flags on teams they stay in are kept. " +
    STEP_UP,
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(MemberPatchSchema) } },
  responses: {
    200: { description: "Updated", content: json(MemberSchema) },
    ...errorResponses(401, 403, 404, 409, 422, 503),
  },
});

const deactivateRoute = createRoute({
  ...access.permission("user.deactivate", { stepUp: true }),
  method: "post",
  path: "/api/v1/t/{tenantId}/members/{id}/deactivate",
  tags: ["People"],
  summary: "Deactivate a member",
  description:
    "Needs user.deactivate. Yourself → 403. Already deactivated, the last active owner, or a member who still " +
    'has open leads or follow-ups ("Hand over their leads first.") → 409. Removes them from every team and ' +
    "switches fixed-user lead sources that pointed at them to none. Their next request to this business gets " +
    "404; other businesses they belong to are not affected. handoverUserId is not used yet (send null). " +
    STEP_UP,
  request: { params: TenantItemParamsSchema, body: { required: true, content: json(DeactivateBodySchema) } },
  responses: {
    200: { description: "Deactivated", content: json(MemberSchema) },
    ...errorResponses(401, 403, 404, 409, 422, 503),
  },
});

const reactivateRoute = createRoute({
  ...access.permission("user.deactivate"),
  method: "post",
  path: "/api/v1/t/{tenantId}/members/{id}/reactivate",
  tags: ["People"],
  summary: "Reactivate a member",
  description: "Needs user.deactivate. Back to active with the same role and no teams. Already active → 409.",
  request: { params: TenantItemParamsSchema },
  responses: {
    200: { description: "Reactivated", content: json(MemberSchema) },
    ...errorResponses(401, 403, 404, 409, 503),
  },
});

memberRoutes.openapi(listRoute, async (c) => c.json(await listMembers(tenantOf(c), c.req.valid("query")), 200));

memberRoutes.openapi(getRoute, async (c) => c.json(await getMember(tenantOf(c), c.req.valid("param").id), 200));

memberRoutes.openapi(patchRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await updateMember(tenantOf(c), c.req.valid("param").id, c.req.valid("json"), meta), 200);
});

memberRoutes.openapi(deactivateRoute, async (c) => {
  c.req.valid("json");
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await deactivateMember(tenantOf(c), c.req.valid("param").id, meta), 200);
});

memberRoutes.openapi(reactivateRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await reactivateMember(tenantOf(c), c.req.valid("param").id, meta), 200);
});
