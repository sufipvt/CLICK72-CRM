import { resolve } from "node:path";
import { config } from "dotenv";
import { defineConfig, env } from "prisma/config";

// Same order as src/config/env.ts: backend/.env first, then the root .env (keys already set are kept).
// Prisma runs this file with backend/ as the working directory.
config({ path: resolve(process.cwd(), ".env") });
config({ path: resolve(process.cwd(), "../.env") });

export default defineConfig({
  schema: "prisma/schema",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    url: env("DATABASE_URL_MIGRATOR"),
  },
});
