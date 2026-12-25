import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { errorResponses } from "../../lib/errors";
import { TenantParamsSchema } from "../../lib/route-schemas";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { authOf } from "../../middleware/session";
import { tenantOf } from "../../middleware/tenant";
import { requestMeta } from "../auth/session.service";
import { TenantPatchSchema, TenantProfileSchema } from "./tenant.schemas";
import { getTenantProfile, updateTenantProfile } from "./tenant.service";

export const tenantRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const ACCESS_ERRORS =
  "Not a member, or the business is closed → 404 NOT_FOUND. Suspended → 403 TENANT_SUSPENDED. " +
  "Read-only → writes give 403 TENANT_READ_ONLY. The business requires two-step login and the caller has none → " +
  "403 MFA_SETUP_REQUIRED.";

const getRoute = createRoute({
  ...access.member(),
  method: "get",
  path: "/api/v1/t/{tenantId}",
  tags: ["Business settings"],
  summary: "Business profile and settings",
  description: `Any active member. ${ACCESS_ERRORS}`,
  request: { params: TenantParamsSchema },
  responses: {
    200: { description: "The business", content: { "application/json": { schema: TenantProfileSchema } } },
    ...errorResponses(401, 403, 404, 503),
  },
});

const patchRoute = createRoute({
  ...access.permission("settings.manage"),
  method: "patch",
  path: "/api/v1/t/{tenantId}",
  tags: ["Business settings"],
  summary: "Change the business profile and settings",
  description:
    "Needs settings.manage (owner). Send only the fields to change; `settings` keys merge into the stored ones. " +
    "Turning settings.mfaRequired on while you don't have two-step login yourself → 422 (fields " +
    "settings.mfaRequired), so you can't lock yourself out. " +
    `Status cannot be changed here. Audited as tenant.updated (field names only). ${ACCESS_ERRORS}`,
  request: {
    params: TenantParamsSchema,
    body: { required: true, content: { "application/json": { schema: TenantPatchSchema } } },
  },
  responses: {
    200: { description: "The updated business", content: { "application/json": { schema: TenantProfileSchema } } },
    ...errorResponses(401, 403, 404, 422, 503),
  },
});

tenantRoutes.openapi(getRoute, async (c) => {
  return c.json(await getTenantProfile(tenantOf(c)), 200);
});

tenantRoutes.openapi(patchRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  const profile = await updateTenantProfile(tenantOf(c), c.req.valid("json"), meta, authOf(c).mfaEnabled);
  return c.json(profile, 200);
});
