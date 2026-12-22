import { createRoute, OpenAPIHono } from "@hono/zod-openapi";
import { errorResponses } from "../../lib/errors";
import { access } from "../../middleware/access";
import { zodValidationHook } from "../../middleware/error-handler";
import type { AppVariables } from "../../middleware/request-id";
import { authOf } from "../../middleware/session";
import { MeResponseSchema } from "./me.schemas";
import { getMe } from "./me.service";

export const meRoutes = new OpenAPIHono<{ Variables: AppVariables }>({ defaultHook: zodValidationHook });

const meRoute = createRoute({
  ...access.session(),
  method: "get",
  path: "/api/v1/me",
  tags: ["Me"],
  summary: "Who am I, and which businesses am I in",
  description:
    "The signed-in user and their active memberships, each with role, permissions, timezone and country. " +
    "No session → 401 UNAUTHENTICATED; a session still waiting for its two-factor code → 401 MFA_REQUIRED.",
  responses: {
    200: { description: "The signed-in user", content: { "application/json": { schema: MeResponseSchema } } },
    ...errorResponses(401, 503),
  },
});

meRoutes.openapi(meRoute, async (c) => {
  return c.json(await getMe(authOf(c).userId), 200);
});
