import type { PermissionKey } from "@click72/shared/permissions";
import { createMiddleware } from "hono/factory";
import { AppError } from "../lib/errors";
import type { AppVariables } from "./request-id";
import { tenantOf } from "./tenant";

/** docs/04 §3 question 4. Runs after `requireTenant`; the permissions come from the caller's role in the database. */
export function requirePermission(key: PermissionKey) {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    if (!tenantOf(c).permissions.includes(key)) throw AppError.forbidden("You don't have access to do this.");
    await next();
  });
}
