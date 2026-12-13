import type { Prisma } from "../generated/prisma";
import type { TxClient } from "./db";
import { uuidv7 } from "./time";

export type AuditActorType = "user" | "system" | "platform_support" | "integration";

export interface AuditEntry {
  tenantId: string | null;
  actorType: AuditActorType;
  actorUserId?: string | null;
  actorPlatformAdminId?: string | null;
  action: string;
  entityType: string;
  entityId?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  requestId?: string | null;
  metadata?: Prisma.InputJsonValue;
}

const SENSITIVE_KEYS = new Set([
  "password",
  "passwordhash",
  "token",
  "secret",
  "apikey",
  "mfasecret",
  "credentials",
  "payload",
]);

function scrubMetadata(value: unknown): Prisma.InputJsonValue {
  if (value === null || value === undefined) return {};
  if (Array.isArray(value)) {
    return value.map((item) => scrubMetadata(item)) as Prisma.InputJsonValue;
  }
  if (typeof value === "object") {
    const out: Record<string, Prisma.InputJsonValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k.toLowerCase())) {
        out[k] = "[REDACTED]";
      } else if (v !== undefined) {
        out[k] = scrubMetadata(v);
      }
    }
    return out;
  }
  return value as Prisma.InputJsonValue;
}

/**
 * Records an immutable audit row inside the caller's Postgres transaction (backendPlan §3.3 rule 11).
 * For pre-tenant/global events (`tenantId === null`), inserts without RETURNING so RLS SELECT isolation holds.
 */
export async function audit(tx: TxClient, entry: AuditEntry): Promise<void> {
  const id = uuidv7();
  const metadata = scrubMetadata(entry.metadata ?? {});

  if (entry.tenantId === null) {
    const metadataJson = JSON.stringify(metadata);
    await tx.$executeRaw`
      INSERT INTO audit_logs (
        id, tenant_id, actor_type, actor_user_id, actor_platform_admin_id,
        action, entity_type, entity_id, ip, user_agent, request_id, metadata
      ) VALUES (
        ${id}::uuid, NULL, ${entry.actorType}, ${entry.actorUserId ?? null}::uuid, ${entry.actorPlatformAdminId ?? null}::uuid,
        ${entry.action}, ${entry.entityType}, ${entry.entityId ?? null}, ${entry.ip ?? null}::inet,
        ${entry.userAgent ?? null}, ${entry.requestId ?? null}, ${metadataJson}::jsonb
      )
    `;
    return;
  }

  await tx.auditLog.create({
    data: {
      id,
      tenantId: entry.tenantId,
      actorType: entry.actorType,
      actorUserId: entry.actorUserId ?? null,
      actorPlatformAdminId: entry.actorPlatformAdminId ?? null,
      action: entry.action,
      entityType: entry.entityType,
      entityId: entry.entityId ?? null,
      ip: entry.ip ?? null,
      userAgent: entry.userAgent ?? null,
      requestId: entry.requestId ?? null,
      metadata,
    },
  });
}
