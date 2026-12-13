import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

// Provide deterministic fallback env values so OpenAPI export works without live secrets (e.g. CI).
process.env.NODE_ENV ??= "development";
process.env.DATABASE_URL ??= "postgresql://c72_app:devpassword@localhost:5435/click72?schema=public";
process.env.REDIS_URL ??= "redis://localhost:6382/0";
process.env.SESSION_PEPPER ??= "openapi-export-placeholder-session-pepper-32";
process.env.C72_DATA_KEY_V1 ??= "openapi-export-placeholder-data-key-v1-32";
process.env.IP_HASH_SALT ??= "openapi-export-placeholder-salt";

const { app, OPENAPI_CONFIG } = await import("../src/app");
const { db } = await import("../src/lib/db");
const { closeRedis } = await import("../src/lib/redis");

function sortKeysDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(sortKeysDeep);
  }
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = sortKeysDeep((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

const doc = app.getOpenAPI31Document(OPENAPI_CONFIG);
const normalized = sortKeysDeep(doc);
const outPath = resolve(import.meta.dir, "../../docs/openapi.json");

await writeFile(outPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
await Promise.allSettled([db.close(), closeRedis()]);
console.log(`Exported OpenAPI spec to ${outPath}`);
