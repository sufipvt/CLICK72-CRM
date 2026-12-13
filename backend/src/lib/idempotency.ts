import { IDEMPOTENCY_KEY_PATTERN } from "@click72/shared/limits";
import type { Prisma } from "../generated/prisma";
import type { TxClient } from "./db";
import { AppError } from "./errors";
import { sha256Hex } from "./hash";

export function parseIdempotencyKeyHeader(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    throw AppError.invalidRequest("Idempotency-Key must be 8–100 characters using [A-Za-z0-9_-].");
  }
  return trimmed;
}

export async function runWithIdempotency<T extends Prisma.InputJsonValue>(
  tx: TxClient,
  params: {
    tenantId: string;
    userId: string;
    key: string | undefined;
    requestPayload: unknown;
    createdStatus?: number;
    execute: () => Promise<T>;
  },
): Promise<{ status: number; body: T; replayed: boolean }> {
  const createdStatus = params.createdStatus ?? 201;
  if (!params.key) {
    const body = await params.execute();
    return { status: createdStatus, body, replayed: false };
  }

  const requestHash = sha256Hex(JSON.stringify(params.requestPayload ?? null));
  const existing = await tx.idempotencyKey.findUnique({
    where: {
      tenantId_userId_key: {
        tenantId: params.tenantId,
        userId: params.userId,
        key: params.key,
      },
    },
  });

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw AppError.conflict("Idempotency-Key was already used with a different request payload.");
    }
    return { status: 200, body: existing.responseBody as T, replayed: true };
  }

  const body = await params.execute();
  await tx.idempotencyKey.create({
    data: {
      tenantId: params.tenantId,
      userId: params.userId,
      key: params.key,
      requestHash,
      responseStatus: createdStatus,
      responseBody: body,
    },
  });

  return { status: createdStatus, body, replayed: false };
}
