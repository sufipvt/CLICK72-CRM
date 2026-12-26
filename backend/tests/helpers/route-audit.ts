import type { OpenAPIHono } from "@hono/zod-openapi";
import { ACCESS_FIELD, isKnownAccess, isPlatformAccess, isTenantAccess } from "../../src/middleware/access";

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

/** Served but not in the OpenAPI document, and public by design. Keep this list tiny. */
const UNDOCUMENTED_PUBLIC = new Set(["GET /openapi"]);

export const TENANT_PREFIX = "/api/v1/t/{tenantId}";
export const PLATFORM_PREFIX = "/api/v1/platform/";

/** The one staff route without a staff session: it starts one (D-030). */
const PLATFORM_LOGIN = "POST /api/v1/platform/auth/login";

/** Any OpenAPIHono app, whatever its Variables: only the route list and the document are read. */
type AnyApp = Pick<OpenAPIHono, "getOpenAPI31Document"> & { routes: readonly { method: string; path: string }[] };

/** Each documented operation as "METHOD /path" → its `x-c72-access` value (undefined when missing). */
export function documentedAccess(app: AnyApp): Map<string, unknown> {
  const doc = app.getOpenAPI31Document({ openapi: "3.1.0", info: { title: "route audit", version: "0" } });
  const out = new Map<string, unknown>();
  for (const [path, item] of Object.entries(doc.paths ?? {})) {
    for (const method of METHODS) {
      const op = (item as Record<string, Record<string, unknown> | undefined>)[method];
      if (op) out.set(`${method.toUpperCase()} ${path}`, op[ACCESS_FIELD]);
    }
  }
  return out;
}

export interface DocumentedRoute {
  method: string;
  path: string;
  access: unknown;
}

/** Documented operations as objects, for suites that call every route. */
export function documentedRoutes(app: AnyApp): DocumentedRoute[] {
  return [...documentedAccess(app)].map(([route, access]) => {
    const [method = "", path = ""] = route.split(" ");
    return { method, path, access };
  });
}

/** Every operation under `/api/v1/t/{tenantId}`, the ones the tenant-isolation suite covers. */
export function tenantRoutes(app: AnyApp): DocumentedRoute[] {
  return documentedRoutes(app).filter((r) => r.path === TENANT_PREFIX || r.path.startsWith(`${TENANT_PREFIX}/`));
}

/**
 * Deny by default (docs/04 §3): every route must declare who may call it. Returns one line per problem:
 * - a documented operation without a known `x-c72-access` marker;
 * - a business route (`/api/v1/t/{tenantId}`) not marked member/permission, or another route marked so;
 * - a staff route (`/api/v1/platform/…`) not marked platform (its login: public), or another route marked so;
 * - a route served by Hono that is not in the OpenAPI document (it would have no marker to check).
 * `app.use(...)` middleware is registered with method ALL and is not a route.
 */
export function routeAccessProblems(app: AnyApp): string[] {
  const problems: string[] = [];

  for (const { method, path, access } of documentedRoutes(app)) {
    const route = `${method} ${path}`;
    if (!isKnownAccess(access)) {
      problems.push(`${route} has no access marker (spread access.public(), access.session(), … into createRoute)`);
      continue;
    }
    const tenantPath = path === TENANT_PREFIX || path.startsWith(`${TENANT_PREFIX}/`);
    if (tenantPath && !isTenantAccess(access)) {
      problems.push(
        `${route} is a business route but is marked ${access} (use access.member() or access.permission())`,
      );
    }
    if (!tenantPath && isTenantAccess(access)) {
      problems.push(`${route} is marked ${access} but has no ${TENANT_PREFIX} in its path`);
    }
    const platformPath = path.startsWith(PLATFORM_PREFIX);
    const platformOk = route === PLATFORM_LOGIN ? access === "public" : isPlatformAccess(access);
    if (platformPath && !platformOk) {
      problems.push(`${route} is a staff route but is marked ${access} (use access.platform())`);
    }
    if (!platformPath && isPlatformAccess(access)) {
      problems.push(`${route} is marked ${access} but is not under ${PLATFORM_PREFIX}`);
    }
  }

  const documented = documentedAccess(app);
  const served = new Set<string>();
  for (const r of app.routes) {
    if (r.method === "ALL") continue;
    served.add(`${r.method} ${r.path.replace(/:([A-Za-z0-9_]+)(\{[^}]*\})?/g, "{$1}")}`);
  }
  for (const route of served) {
    if (!documented.has(route) && !UNDOCUMENTED_PUBLIC.has(route)) {
      problems.push(`${route} is served but not in the OpenAPI document, so it has no access marker`);
    }
  }
  return problems.sort();
}
