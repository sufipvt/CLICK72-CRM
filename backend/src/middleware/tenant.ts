import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import { z } from "zod";
import { db } from "../lib/db";
import { AppError } from "../lib/errors";
import { mfaRequiredIn } from "../modules/tenant/tenant.service";
import type { AppVariables, TenantAccess } from "./request-id";
import { authOf } from "./session";

const uuid = z.uuid();
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * docs/04 §3 questions 2 and 3: is the caller an active member of the business in the URL, and may that
 * business be used right now? Runs after `requireAuth`, on every request, with no cache (D-024, D-026).
 *
 * The tenant id comes from the path only. Not a UUID, no membership, membership not active, business
 * missing or closed → the same 404, so nobody can probe which businesses exist. Suspended → 403
 * TENANT_SUSPENDED. Read-only → reads pass, writes get 403 TENANT_READ_ONLY. trial/active/past_due pass.
 */
export function requireTenant() {
  return createMiddleware<{ Variables: AppVariables }>(async (c, next) => {
    const { userId, mfaEnabled } = authOf(c);
    const parsed = uuid.safeParse(c.req.param("tenantId"));
    if (!parsed.success) throw AppError.notFound();
    const tenantId = parsed.data;

    const found = await db.withTenant({ tenantId, userId }, async (tx) => {
      const membership = await tx.tenantUser.findUnique({
        where: { tenantId_userId: { tenantId, userId } },
        select: { id: true, status: true, roleId: true },
      });
      if (membership?.status !== "active") return null;
      const tenant = await tx.tenant.findUnique({
        where: { id: tenantId },
        select: { status: true, timezone: true, defaultCountry: true, settings: true },
      });
      const role = await tx.role.findUnique({
        where: { id: membership.roleId },
        select: { key: true, permissions: true },
      });
      if (!tenant || !role) return null;
      return { membership, tenant, role };
    });
    if (!found || found.tenant.status === "closed") throw AppError.notFound();

    const { membership, tenant, role } = found;
    if (tenant.status === "suspended") {
      throw AppError.tenantSuspended("This business account is suspended. Please contact Click 72 support.");
    }
    if (tenant.status === "read_only" && !SAFE_METHODS.has(c.req.method)) {
      throw AppError.tenantReadOnly("This business account is read-only, so changes can't be saved right now.");
    }
    if (!mfaEnabled && mfaRequiredIn(tenant.settings)) throw AppError.mfaSetupRequired();

    c.set("tenant", {
      tenantId,
      userId,
      membershipId: membership.id,
      roleKey: role.key,
      permissions: role.permissions,
      timezone: tenant.timezone,
      defaultCountry: tenant.defaultCountry,
    });
    await next();
  });
}

/** The business context on a route behind `requireTenant`. Throws if a route forgot the marker, so it never fails open. */
export function tenantOf(c: Context<{ Variables: AppVariables }>): TenantAccess {
  const tenant = c.get("tenant");
  if (!tenant) throw AppError.notFound();
  return tenant;
}
