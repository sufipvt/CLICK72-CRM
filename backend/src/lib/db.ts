import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { z } from "zod";
import { env } from "../config/env";
import { Prisma, PrismaClient } from "../generated/prisma";
import { AppError } from "./errors";

const uuidSchema = z.string().uuid();

const appPool = new Pool({
  connectionString: env.DATABASE_URL,
  max: 15,
});

const workerPool =
  env.DATABASE_URL_WORKER === env.DATABASE_URL
    ? appPool
    : new Pool({
        connectionString: env.DATABASE_URL_WORKER,
        max: 10,
      });

const platformPool =
  env.DATABASE_URL_PLATFORM === env.DATABASE_URL
    ? appPool
    : new Pool({
        connectionString: env.DATABASE_URL_PLATFORM,
        max: 5,
      });

const prismaApp = new PrismaClient({
  adapter: new PrismaPg(appPool),
});

const prismaWorker =
  workerPool === appPool
    ? prismaApp
    : new PrismaClient({
        adapter: new PrismaPg(workerPool),
      });

const prismaPlatform =
  platformPool === appPool
    ? prismaApp
    : new PrismaClient({
        adapter: new PrismaPg(platformPool),
      });

export type TxClient = Parameters<Parameters<typeof prismaApp.$transaction>[0]>[0];

export type TenantContext = {
  tenantId: string;
  userId?: string;
  actor?: "user" | "worker" | "platform_support";
};

function assertValidUuid(value: string, label: string): string {
  const parsed = uuidSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(`Invalid ${label} in TenantContext: "${value}"`);
  }
  return parsed.data;
}

/**
 * Runs a callback inside a PostgreSQL transaction scoped to a single tenant
 * via `SET LOCAL app.tenant_id`, `app.user_id`, and `app.actor` (D-004).
 */
export async function withTenant<T>(ctx: TenantContext, fn: (tx: TxClient) => Promise<T>): Promise<T> {
  const tenantId = assertValidUuid(ctx.tenantId, "tenantId");
  const userId = ctx.userId ? assertValidUuid(ctx.userId, "userId") : "";
  const actor = ctx.actor ?? "user";

  return prismaApp.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${tenantId}, true), set_config('app.user_id', ${userId}, true), set_config('app.actor', ${actor}, true)`;
    return fn(tx);
  });
}

/**
 * Runs identity work that belongs to no business: login, sessions, "who am I" (D-024).
 * Uses the `c72_app` role with `app.tenant_id` empty, so every tenant table returns zero rows, except the
 * caller's own `tenant_users` rows when `userId` is given (policy `tenant_users_self_select`).
 * `users`, `sessions` and tenant-less `audit_logs` inserts are the tables meant to be used here.
 */
export async function asIdentity<T>(fn: (tx: TxClient) => Promise<T>, opts: { userId?: string } = {}): Promise<T> {
  const userId = opts.userId ? assertValidUuid(opts.userId, "userId") : "";

  return prismaApp.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true), set_config('app.user_id', ${userId}, true), set_config('app.actor', 'user', true)`;
    return fn(tx);
  });
}

/**
 * Runs a background worker job scoped to a specific tenant (`c72_worker` role + RLS).
 */
export async function asWorker<T>(tenantId: string, fn: (tx: TxClient) => Promise<T>): Promise<T> {
  const validTenantId = assertValidUuid(tenantId, "tenantId");

  return prismaWorker.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${validTenantId}, true), set_config('app.user_id', '', true), set_config('app.actor', 'worker', true)`;
    return fn(tx);
  });
}

/**
 * Runs a global worker operation without a tenant context (e.g. polling queue tables
 * before delegating per-tenant work to `asWorker`).
 */
export async function asWorkerGlobal<T>(fn: (tx: TxClient) => Promise<T>): Promise<T> {
  return prismaWorker.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', '', true), set_config('app.user_id', '', true), set_config('app.actor', 'worker', true)`;
    return fn(tx);
  });
}

/**
 * Runs a platform-admin operation using the `c72_platform` role (optionally scoped under a support grant).
 */
export async function asPlatform<T>(fn: (tx: TxClient) => Promise<T>, tenantId?: string): Promise<T> {
  const validTenantId = tenantId ? assertValidUuid(tenantId, "tenantId") : "";

  return prismaPlatform.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT set_config('app.tenant_id', ${validTenantId}, true), set_config('app.user_id', '', true), set_config('app.actor', 'platform_support', true)`;
    return fn(tx);
  });
}

export async function pingDb(): Promise<void> {
  await prismaApp.$queryRaw`SELECT 1`;
}

export async function closeDb(): Promise<void> {
  const clients = new Set([prismaApp, prismaWorker, prismaPlatform]);
  await Promise.all([...clients].map((client) => client.$disconnect()));

  const pools = new Set([appPool, workerPool, platformPool]);
  await Promise.all([...pools].map((pool) => pool.end()));
}

export const db = {
  withTenant,
  asIdentity,
  asWorker,
  asWorkerGlobal,
  asPlatform,
  ping: pingDb,
  close: closeDb,
};

/**
 * Turns a unique-constraint failure (Prisma P2002) into 409 CONFLICT with a plain message. Services pre-check
 * names first; this covers two requests racing past the check.
 */
export async function conflictOnDuplicate<T>(work: Promise<T>, message: string): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") throw AppError.conflict(message);
    throw err;
  }
}
