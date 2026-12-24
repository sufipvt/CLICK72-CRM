import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { env } from "../../config/env";
import { readSessionCookie, writeSessionCookie } from "../../lib/cookies";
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
import { acceptInvitation, lookupInvitation } from "./invitation-accept.service";
import {
  InvitationAcceptBodySchema,
  InvitationAcceptResponseSchema,
  InvitationCreateSchema,
  InvitationListSchema,
  InvitationLookupSchema,
  InvitationSchema,
  InvitationTokenBodySchema,
} from "./invitations.schemas";
import { createInvitation, listInvitations, resendInvitation, revokeInvitation } from "./invitations.service";

export const invitationRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const createRouteDef = createRoute({
  ...access.permission("user.invite"),
  method: "post",
  path: "/api/v1/t/{tenantId}/invitations",
  tags: ["People"],
  summary: "Invite someone by email",
  description:
    "Needs user.invite. Accepts Idempotency-Key. Emails a link (7 days, single use). roleKey owner → 422. " +
    "The email already belongs to a member (active or deactivated) → 409. An open invite for the same email is " +
    "replaced: its link stops working. teamId must be a team of this business (422). Limit 50 invitations per " +
    "business per day (with resends) → 429.",
  request: {
    params: TenantParamsSchema,
    headers: IdempotencyHeaderSchema,
    body: { required: true, content: json(InvitationCreateSchema) },
  },
  responses: {
    201: { description: "Invited; the email is on its way", content: json(InvitationSchema) },
    200: { description: "Repeat of an earlier request with the same Idempotency-Key", content: json(InvitationSchema) },
    ...errorResponses(400, 401, 403, 404, 409, 422, 429, 503),
  },
});

const listRoute = createRoute({
  ...access.permission("user.invite"),
  method: "get",
  path: "/api/v1/t/{tenantId}/invitations",
  tags: ["People"],
  summary: "Open invitations",
  description:
    "Needs user.invite. Not yet accepted or revoked, newest first; expired ones included (resend them). nextCursor is always null.",
  request: { params: TenantParamsSchema },
  responses: {
    200: { description: "Open invitations", content: json(InvitationListSchema) },
    ...errorResponses(401, 403, 404, 503),
  },
});

const resendRoute = createRoute({
  ...access.permission("user.invite"),
  method: "post",
  path: "/api/v1/t/{tenantId}/invitations/{id}/resend",
  tags: ["People"],
  summary: "Send an invitation again",
  description:
    "Needs user.invite. Replaces the invitation with a new one (new id, new 7-day link; the old link stops " +
    "working) and emails it. Already accepted or revoked → 409. Counts toward the daily limit (429).",
  request: { params: TenantItemParamsSchema },
  responses: {
    201: { description: "The new invitation", content: json(InvitationSchema) },
    ...errorResponses(401, 403, 404, 409, 429, 503),
  },
});

const revokeRoute = createRoute({
  ...access.permission("user.invite"),
  method: "post",
  path: "/api/v1/t/{tenantId}/invitations/{id}/revoke",
  tags: ["People"],
  summary: "Revoke an invitation",
  description: "Needs user.invite. The link stops working. Already accepted or revoked → 409.",
  request: { params: TenantItemParamsSchema },
  responses: { 204: { description: "Revoked" }, ...errorResponses(401, 403, 404, 409, 503) },
});

const BAD_LINK =
  'A wrong, expired, used or revoked link gives 422 VALIDATION_FAILED "This link has expired or was already ' +
  'used." (fields.token). Limit 30 per IP per hour → 429. Needs X-C72-Client: 1.';

const lookupRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/invitations/lookup",
  tags: ["Auth"],
  summary: "What an invitation link is for",
  description:
    "Public: the person opening the link may have no account yet. Business name, role, the invited email, " +
    `and whether an account exists for it (decides which accept form to show). ${BAD_LINK}`,
  request: { body: { required: true, content: json(InvitationTokenBodySchema) } },
  responses: {
    200: { description: "The invitation", content: json(InvitationLookupSchema) },
    ...errorResponses(400, 403, 413, 422, 429, 503),
  },
});

const acceptRoute = createRoute({
  ...access.public(),
  method: "post",
  path: "/api/v1/auth/invitations/accept",
  tags: ["Auth"],
  summary: "Accept an invitation",
  description:
    "Public. No account for the invited email: send name + password (rules as at sign-up, 422 with fields); " +
    "the account is created with the email verified, joins the business, and the session cookie is set. " +
    "Account exists: the caller must already be signed in as that account (send only the token); otherwise " +
    '401 UNAUTHENTICATED "Sign in as j•••@example.com to accept." and nothing changes. Already a member → 409. ' +
    BAD_LINK,
  request: { body: { required: true, content: json(InvitationAcceptBodySchema) } },
  responses: {
    200: { description: "Joined", content: json(InvitationAcceptResponseSchema) },
    ...errorResponses(400, 401, 403, 409, 413, 422, 429, 503),
  },
});

invitationRoutes.openapi(createRouteDef, async (c) => {
  const key = parseIdempotencyKeyHeader(c.req.header("Idempotency-Key"));
  const result = await createInvitation(tenantOf(c), c.req.valid("json"), key, requestMeta(c, c.get("requestId")));
  return result.status === 201 ? c.json(result.body, 201) : c.json(result.body, 200);
});

invitationRoutes.openapi(listRoute, async (c) =>
  c.json({ items: await listInvitations(tenantOf(c)), nextCursor: null }, 200),
);

invitationRoutes.openapi(resendRoute, async (c) => {
  const meta = requestMeta(c, c.get("requestId"));
  return c.json(await resendInvitation(tenantOf(c), c.req.valid("param").id, meta), 201);
});

invitationRoutes.openapi(revokeRoute, async (c) => {
  await revokeInvitation(tenantOf(c), c.req.valid("param").id, requestMeta(c, c.get("requestId")));
  return c.body(null, 204);
});

invitationRoutes.openapi(lookupRoute, async (c) =>
  c.json(await lookupInvitation(c.req.valid("json").token, requestMeta(c, c.get("requestId"))), 200),
);

invitationRoutes.openapi(acceptRoute, async (c) => {
  const result = await acceptInvitation(c.req.valid("json"), requestMeta(c, c.get("requestId")), readSessionCookie(c));
  if (result.session) writeSessionCookie(c, result.session.rawToken, env.SESSION_MAX_DAYS * 86_400);
  return c.json({ tenantId: result.tenantId, newAccount: result.newAccount }, 200);
});
