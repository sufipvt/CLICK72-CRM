import { Client } from "pg";

// Every suite runs in one process and shares the pools in src/lib/db.ts, so no suite may call closeDb():
// the next file would get "Cannot use a pool after calling end on the pool".

export function assertTestDatabase(rawUrl: string | undefined, label: string): string {
  if (!rawUrl) {
    throw new Error(`${label} is required for tests`);
  }
  const dbName = new URL(rawUrl).pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    throw new Error(`Refusing to run destructive test setup on non-test database "${dbName}" (${label})`);
  }
  return rawUrl;
}

/** Connects as the migrator role, which bypasses RLS, for setup and checks the app roles may not do. */
export async function connectAdminClient(): Promise<Client> {
  assertTestDatabase(process.env.DATABASE_URL, "DATABASE_URL");
  const client = new Client({
    connectionString: assertTestDatabase(process.env.DATABASE_URL_MIGRATOR, "DATABASE_URL_MIGRATOR"),
  });
  await client.connect();
  return client;
}

/**
 * Empties every table a suite writes to. Truncating `tenants` cascades to `roles`, which would also remove
 * the system roles that only the migration creates (D-023), so they are put back in the same transaction.
 */
export async function resetTestTables(client: Client): Promise<void> {
  await client.query("BEGIN");
  try {
    await client.query("CREATE TEMP TABLE kept_roles ON COMMIT DROP AS SELECT * FROM roles WHERE tenant_id IS NULL");
    await client.query(
      "TRUNCATE TABLE tenants, users, platform_admins, webhook_events, audit_logs, idempotency_keys CASCADE",
    );
    await client.query("INSERT INTO roles SELECT * FROM kept_roles");
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  }
}

export async function systemRoleId(client: Client, key: string): Promise<string> {
  const { rows } = await client.query<{ id: string }>("SELECT id FROM roles WHERE tenant_id IS NULL AND key = $1", [
    key,
  ]);
  if (rows.length !== 1 || !rows[0]) throw new Error(`Expected one system role "${key}", found ${rows.length}`);
  return rows[0].id;
}
