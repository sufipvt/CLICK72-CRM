import type { OpenAPIHono } from "@hono/zod-openapi";
import { ACCESS_FIELD, ACCESS_LEVELS } from "../../src/middleware/access";

const METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;

/** Served but not in the OpenAPI document, and public by design. Keep this list tiny. */
const UNDOCUMENTED_PUBLIC = new Set(["GET /openapi"]);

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

/**
 * Deny by default (docs/04 §3): every route must declare who may call it. Returns one line per problem:
 * - a documented operation without a known `x-c72-access` marker;
 * - a route served by Hono that is not in the OpenAPI document (it would have no marker to check).
 * `app.use(...)` middleware is registered with method ALL and is not a route.
 */
export function routeAccessProblems(app: AnyApp): string[] {
  const documented = documentedAccess(app);
  const problems: string[] = [];

  for (const [route, level] of documented) {
    if (!ACCESS_LEVELS.includes(level as (typeof ACCESS_LEVELS)[number])) {
      problems.push(`${route} has no access marker (spread access.public() or access.session() into createRoute)`);
    }
  }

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
