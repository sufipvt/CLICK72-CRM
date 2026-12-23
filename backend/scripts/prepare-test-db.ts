import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";
import { loadTestEnv } from "./lib/test-env";

loadTestEnv();
loadDotenv({ path: resolve(import.meta.dir, "../.env") });
loadDotenv({ path: resolve(import.meta.dir, "../../.env") });

function extractDbName(rawUrl: string | undefined, varName: string): string {
  if (!rawUrl) {
    console.error(`Refusing to run tests: ${varName} is not set.`);
    process.exit(1);
  }
  const parsed = new URL(rawUrl);
  const dbName = parsed.pathname.replace(/^\//, "");
  if (!dbName.endsWith("_test")) {
    console.error(`Refusing to run tests: ${varName} points to database "${dbName}", which does not end in "_test".`);
    process.exit(1);
  }
  return dbName;
}

const appUrl = process.env.DATABASE_URL;
const appDbName = extractDbName(appUrl, "DATABASE_URL");
const migratorUrl = process.env.DATABASE_URL_MIGRATOR ?? appUrl;
const migratorDbName = extractDbName(migratorUrl, "DATABASE_URL_MIGRATOR");

if (appDbName !== migratorDbName) {
  console.error(
    `Refusing to run tests: DATABASE_URL (${appDbName}) and DATABASE_URL_MIGRATOR (${migratorDbName}) point to different databases.`,
  );
  process.exit(1);
}

for (const extraVar of ["DATABASE_URL_WORKER", "DATABASE_URL_PLATFORM"] as const) {
  if (process.env[extraVar]) {
    const extraDb = extractDbName(process.env[extraVar], extraVar);
    if (extraDb !== appDbName) {
      console.error(`Refusing to run tests: ${extraVar} (${extraDb}) must match ${appDbName}.`);
      process.exit(1);
    }
  }
}

const adminUrl = new URL(migratorUrl as string);
adminUrl.pathname = "/postgres";

const adminClient = new Client({ connectionString: adminUrl.toString() });
await adminClient.connect();
try {
  const existing = await adminClient.query("SELECT 1 FROM pg_database WHERE datname = $1", [appDbName]);
  if (existing.rowCount === 0) {
    const safeIdent = `"${appDbName.replace(/"/g, '""')}"`;
    await adminClient.query(`CREATE DATABASE ${safeIdent}`);
    console.log(`Created test database "${appDbName}".`);
  }
} finally {
  await adminClient.end();
}

const backendRoot = resolve(import.meta.dir, "..");
const proc = Bun.spawnSync(["bun", "x", "prisma", "migrate", "deploy"], {
  cwd: backendRoot,
  env: {
    ...process.env,
    DATABASE_URL: appUrl,
    DATABASE_URL_MIGRATOR: migratorUrl,
  },
  stdout: "inherit",
  stderr: "inherit",
});

if (proc.exitCode !== 0) {
  console.error(`Failed to migrate test database "${appDbName}".`);
  process.exit(proc.exitCode || 1);
}

// D-020: migrations leave the runtime roles without a password; set them from the test URLs.
const rolePasswords = Bun.spawnSync(["bun", "run", "scripts/set-role-passwords.ts"], {
  cwd: backendRoot,
  env: process.env,
  stdout: "inherit",
  stderr: "inherit",
});

if (rolePasswords.exitCode !== 0) {
  console.error(`Failed to set database role passwords for "${appDbName}".`);
  process.exit(rolePasswords.exitCode || 1);
}

console.log(`Test database "${appDbName}" is ready.`);
