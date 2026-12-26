import { resolve } from "node:path";
import { config as loadDotenv } from "dotenv";
import { z } from "zod";
import { parseIpAllowlist } from "../lib/ip-allowlist";

// Load backend/.env first, then root .env (no-op for keys already in process.env)
loadDotenv({ path: resolve(import.meta.dir, "../../.env") });
loadDotenv({ path: resolve(import.meta.dir, "../../../.env") });

const booleanString = z.enum(["true", "false"]).transform((v) => v === "true");

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),

  // Origins & HTTP limits
  APP_ORIGINS: z
    .string()
    .default("http://localhost:5173,http://localhost:5174")
    .transform((raw) =>
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.string().url()).min(1)),
  PUBLIC_APP_URL: z.string().url().default("http://localhost:5173"),
  MAX_BODY_BYTES: z.coerce.number().int().positive().default(1_048_576),
  // Proxies in front of the API that append to X-Forwarded-For (Caddy = 1). 0 = use the socket address (D-020).
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),

  // Staff routes (/api/v1/platform/*) answer 404 to any other IP. Empty = off. A bad entry stops startup (D-030).
  PLATFORM_IP_ALLOWLIST: z
    .string()
    .default("")
    .transform((raw, ctx) => {
      try {
        return parseIpAllowlist(raw);
      } catch (err) {
        ctx.addIssue({ code: "custom", message: (err as Error).message });
        return z.NEVER;
      }
    }),

  // Database URLs (c72_app primary; worker/platform optional in single-role setups)
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required (c72_app role)"),
  DATABASE_URL_WORKER: z.string().min(1).optional(),
  DATABASE_URL_PLATFORM: z.string().min(1).optional(),

  // Redis (BullMQ + fixed-window rate limiter)
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  // Auth, Session & Encryption keys
  SESSION_PEPPER: z.string().min(32, "SESSION_PEPPER must be at least 32 characters"),
  SESSION_IDLE_HOURS: z.coerce.number().int().positive().default(12),
  SESSION_MAX_DAYS: z.coerce.number().int().positive().default(7),
  C72_DATA_KEY_V1: z.string().min(32, "C72_DATA_KEY_V1 must be 32+ bytes (base64)"),
  C72_DATA_KEY_CURRENT: z.coerce.number().int().positive().default(1),
  IP_HASH_SALT: z.string().min(16, "IP_HASH_SALT must be at least 16 characters"),

  // Rate limiting
  RATE_LIMIT_ENABLED: booleanString.default(true),

  // Email, sent by the worker only (D-027): Mailpit's HTTP API locally, Resend in production
  EMAIL_PROVIDER: z.enum(["mailpit", "resend"]).default("mailpit"),
  EMAIL_API_KEY: z.string().optional(),
  EMAIL_FROM: z
    .string()
    .regex(/^[^<>]+<[^\s<>@]+@[^\s<>@]+>$/, 'EMAIL_FROM must look like "Name <address@domain>"')
    .default("Click 72 CRM <no-reply@mail.click72.com>"),
  MAILPIT_URL: z.string().url().default("http://localhost:8025"),

  // Command-line scripts only; the API and worker never read these (D-023)
  SEED_USER_PASSWORD: z.string().optional(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
});

export type Env = Omit<z.infer<typeof envSchema>, "DATABASE_URL_WORKER" | "DATABASE_URL_PLATFORM"> & {
  DATABASE_URL_WORKER: string;
  DATABASE_URL_PLATFORM: string;
};

function parseEnv(raw: Record<string, string | undefined>): Env {
  const result = envSchema.safeParse(raw);

  if (!result.success) {
    const formatted = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");

    process.stderr.write(`\n[FATAL] Invalid environment configuration:\n${formatted}\n`);
    process.exit(1);
  }

  const data = result.data;
  // Production must really deliver: Mailpit would swallow every email (D-027).
  if (data.NODE_ENV === "production" && (data.EMAIL_PROVIDER !== "resend" || !data.EMAIL_API_KEY)) {
    process.stderr.write(
      "\n[FATAL] Invalid environment configuration:\n  - EMAIL_PROVIDER: production needs resend and EMAIL_API_KEY\n",
    );
    process.exit(1);
  }
  return {
    ...data,
    DATABASE_URL_WORKER: data.DATABASE_URL_WORKER ?? data.DATABASE_URL,
    DATABASE_URL_PLATFORM: data.DATABASE_URL_PLATFORM ?? data.DATABASE_URL,
  };
}

export const env: Env = parseEnv(process.env);
