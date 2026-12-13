import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

loadDotenv({ path: resolve(import.meta.dir, "../.env") });
loadDotenv({ path: resolve(import.meta.dir, "../../.env") });

const GLOBAL_ALLOWLIST = new Set([
  "users",
  "platform_admins",
  "plans",
  "sessions",
  "platform_sessions",
  "platform_audit_logs",
  "email_verifications",
  "password_resets",
  "announcements",
  "feature_flags",
  "_prisma_migrations",
]);

const connectionString = process.env.DATABASE_URL_MIGRATOR;
if (!connectionString) {
  console.error("RLS Lint Failed: DATABASE_URL_MIGRATOR is not set.");
  process.exit(1);
}

const client = new Client({ connectionString });
await client.connect();

const { rows } = await client.query(`
  SELECT
    c.relname AS table_name,
    c.relrowsecurity AS rls_enabled,
    c.relforcerowsecurity AS rls_forced,
    EXISTS (
      SELECT 1 FROM information_schema.columns col
      WHERE col.table_schema = 'public' AND col.table_name = c.relname AND col.column_name = 'tenant_id'
    ) AS has_tenant_id,
    (SELECT count(*) FROM pg_policies p WHERE p.schemaname = 'public' AND p.tablename = c.relname) AS policy_count
  FROM pg_class c
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = 'public' AND c.relkind = 'r';
`);

const errors: string[] = [];
for (const row of rows) {
  if (GLOBAL_ALLOWLIST.has(row.table_name)) continue;
  if (!row.has_tenant_id && row.table_name !== "tenants") {
    errors.push(`Table "${row.table_name}" lacks tenant_id and is not on GLOBAL_ALLOWLIST.`);
  }
  if (!row.rls_enabled || !row.rls_forced || Number(row.policy_count) === 0) {
    errors.push(`Tenant table "${row.table_name}" is missing RLS, FORCE RLS, or a policy.`);
  }
}

await client.end();
if (errors.length > 0) {
  console.error(`RLS Lint Failed:\n${errors.join("\n")}`);
  process.exit(1);
}
console.log("RLS Lint Passed: All tenant tables are properly isolated.");
