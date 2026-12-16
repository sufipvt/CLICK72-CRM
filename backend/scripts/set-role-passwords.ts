import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { Client } from "pg";

// Sets the passwords of the runtime database roles from the connection URLs in the environment (D-020).
// Run after every migrate: migrations never carry real passwords, the environment does.
loadDotenv({ path: resolve(import.meta.dir, "../.env") });
loadDotenv({ path: resolve(import.meta.dir, "../../.env") });

const ROLE_URL_VARS = [
  ["c72_app", "DATABASE_URL"],
  ["c72_worker", "DATABASE_URL_WORKER"],
  ["c72_platform", "DATABASE_URL_PLATFORM"],
] as const;

const migratorUrl = process.env.DATABASE_URL_MIGRATOR;
if (!migratorUrl) {
  console.error("db:role-passwords failed: DATABASE_URL_MIGRATOR is not set.");
  process.exit(1);
}

const client = new Client({ connectionString: migratorUrl });
await client.connect();

const problems: string[] = [];
try {
  for (const [role, varName] of ROLE_URL_VARS) {
    const raw = process.env[varName];
    if (!raw) {
      console.log(`Skipped ${role}: ${varName} is not set.`);
      continue;
    }
    const url = new URL(raw);
    if (decodeURIComponent(url.username) !== role) {
      problems.push(`${varName} must connect as "${role}", not "${decodeURIComponent(url.username)}".`);
      continue;
    }
    const password = decodeURIComponent(url.password);
    if (!password) {
      problems.push(`${varName} has no password.`);
      continue;
    }
    if (process.env.NODE_ENV === "production" && password.length < 24) {
      problems.push(`${varName}: production role passwords must be at least 24 characters.`);
      continue;
    }
    // ALTER ROLE takes no bind parameters; the role name is from the fixed list above and the
    // password is quoted with the driver's escapeLiteral.
    await client.query(`ALTER ROLE ${role} PASSWORD ${client.escapeLiteral(password)}`);
    console.log(`Set password for ${role} from ${varName}.`);
  }
} finally {
  await client.end();
}

if (problems.length > 0) {
  console.error(`db:role-passwords failed:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
  process.exit(1);
}
