import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";

/**
 * Test runs always use NODE_ENV=test and backend/.env.test (D-027). `override` makes the test file win over
 * backend/.env, which Bun or env.ts may have loaded first. CI has no .env.test and sets its variables directly.
 */
export function loadTestEnv(): void {
  process.env.NODE_ENV = "test";
  loadDotenv({ path: resolve(import.meta.dir, "../../.env.test"), override: true, quiet: true });
}
