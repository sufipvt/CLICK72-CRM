import {
  formatLeadDisplayNumber,
  type LeadSourceType,
  type LeadStatus,
  normalisePhone,
  resolveTenantSettings,
} from "@click72/shared";
import type { Prisma } from "../../generated/prisma";
import { audit } from "../../lib/audit";
import { db, type TxClient } from "../../lib/db";
import { AppError } from "../../lib/errors";
import { runWithIdempotency } from "../../lib/idempotency";
import { uuidv7 } from "../../lib/time";
import type { TenantAccess } from "../../middleware/request-id";
import type { RequestMeta } from "../auth/session.service";
import { assertCan, scopeWhere } from "./leads.policy";
import type { LeadCreateBody, LeadDto } from "./leads.schemas";

const OUT_OF_SCOPE_DUPLICATE_MESSAGE = "A lead with this number already exists. Ask your manager.";

const LEAD_SELECT = {
  id: true,
  leadNumber: true,
  customerName: true,
  phoneRaw: true,
  normalisedPhone: true,
  phoneValid: true,
  altPhoneRaw: true,
  altNormalisedPhone: true,
  email: true,
  city: true,
  state: true,
  interestedIn: true,
  message: true,
  status: true,
  possibleDuplicate: true,
  duplicateOfLeadId: true,
  enquiryCount: true,
  lastEnquiryAt: true,
  nextFollowUpAt: true,
  createdAt: true,
  updatedAt: true,
  version: true,
  archivedAt: true,
  source: { select: { id: true, name: true, type: true } },
  assignedUser: { select: { id: true, user: { select: { name: true } } } },
} satisfies Prisma.LeadSelect;

type LeadRow = Prisma.LeadGetPayload<{ select: typeof LEAD_SELECT }>;

function trimOrNull(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function toLeadDto(row: LeadRow, prefix: string): LeadDto {
  return {
    id: row.id,
    leadNumber: Number(row.leadNumber),
    displayNumber: formatLeadDisplayNumber(row.leadNumber, prefix),
    customerName: row.customerName,
    phone: {
      raw: row.phoneRaw,
      e164: row.normalisedPhone,
      valid: row.phoneValid,
    },
    altPhone: row.altPhoneRaw
      ? {
          raw: row.altPhoneRaw,
          e164: row.altNormalisedPhone,
          valid: row.altNormalisedPhone !== null,
        }
      : null,
    email: row.email,
    city: row.city,
    state: row.state,
    interestedIn: row.interestedIn,
    message: row.message,
    source: {
      id: row.source.id,
      name: row.source.name,
      type: row.source.type as LeadSourceType,
    },
    status: row.status as LeadStatus,
    assignee: row.assignedUser
      ? {
          userId: row.assignedUser.id,
          name: row.assignedUser.user.name,
        }
      : null,
    possibleDuplicate: row.possibleDuplicate,
    duplicateOfLeadId: row.duplicateOfLeadId,
    enquiryCount: row.enquiryCount,
    lastEnquiryAt: row.lastEnquiryAt?.toISOString() ?? null,
    nextFollowUpAt: row.nextFollowUpAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    version: row.version,
    archivedAt: row.archivedAt?.toISOString() ?? null,
  };
}

async function prefixForTenant(tx: TxClient, tenantId: string): Promise<string> {
  const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, select: { settings: true } });
  return resolveTenantSettings(tenant?.settings).leadNumberPrefix;
}

function presentFieldNames(input: LeadCreateBody): string[] {
  const fields: string[] = ["customerName", "phone", "sourceId"];
  if (trimOrNull(input.altPhone)) fields.push("altPhone");
  if (trimOrNull(input.email)) fields.push("email");
  if (trimOrNull(input.city)) fields.push("city");
  if (trimOrNull(input.state)) fields.push("state");
  if (trimOrNull(input.interestedIn)) fields.push("interestedIn");
  if (trimOrNull(input.message)) fields.push("message");
  if (input.force) fields.push("force");
  return fields;
}

export interface CreateLeadInternalOpts {
  /** Override generated UUID (used by db:seed for deterministic ids). */
  leadId?: string;
  /** Override assignee resolution (e.g. seed assigning to specific salespersons or leaving unassigned). */
  assignedUserId?: string | null;
  /** Timestamp override (used by db:seed). */
  now?: Date;
  /** Audit request context; omitted in db:seed. */
  meta?: RequestMeta;
  /** Skip audit_logs rows during db:seed so test fixtures start with empty audit_logs (D-023). */
  skipAudit?: boolean;
}

/**
 * Shared transactional lead creation used by both `POST /leads` and `db:seed` so phone normalisation,
 * advisory locks, duplicate checks, counters, enquiry/activity history, and assignment match identically.
 */
export async function insertLeadTx(
  tx: TxClient,
  ctx: TenantAccess,
  input: LeadCreateBody,
  opts: CreateLeadInternalOpts = {},
): Promise<LeadDto> {
  const source = await tx.leadSource.findUnique({
    where: { id: input.sourceId },
    select: { id: true, name: true, status: true },
  });
  if (source?.status !== "active") {
    throw AppError.invalid("Choose an active lead source.", [
      { path: "sourceId", message: "Choose an active lead source of this business." },
    ]);
  }

  const primaryPhone = normalisePhone(input.phone, ctx.defaultCountry);
  const altRaw = trimOrNull(input.altPhone);
  const altPhone = altRaw ? normalisePhone(altRaw, ctx.defaultCountry) : null;

  // Deduplicate and sort so concurrent callers locking two numbers (e.g. swapped phone/altPhone) cannot deadlock.
  const distinctE164s = [
    ...new Set([primaryPhone.e164, altPhone?.e164].filter((v): v is string => typeof v === "string")),
  ].sort();

  for (const e164 of distinctE164s) {
    const lockKey = `${ctx.tenantId}:${e164}`;
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${lockKey}, 0))`;
  }

  const prefix = await prefixForTenant(tx, ctx.tenantId);

  let duplicateOfLeadId: string | null = null;
  if (distinctE164s.length > 0) {
    const existingPhoneLead = await tx.lead.findFirst({
      where: {
        archivedAt: null,
        OR: [{ normalisedPhone: { in: distinctE164s } }, { altNormalisedPhone: { in: distinctE164s } }],
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        leadNumber: true,
        customerName: true,
        status: true,
        assignedUser: { select: { user: { select: { name: true } } } },
      },
    });

    if (existingPhoneLead) {
      if (!input.force) {
        const visible = await tx.lead.findFirst({
          where: { AND: [scopeWhere(ctx), { id: existingPhoneLead.id }] },
          select: { id: true },
        });
        if (visible) {
          throw AppError.duplicateLead("A lead with this phone number already exists.", {
            id: existingPhoneLead.id,
            leadNumber: Number(existingPhoneLead.leadNumber),
            displayNumber: formatLeadDisplayNumber(existingPhoneLead.leadNumber, prefix),
            customerName: existingPhoneLead.customerName,
            status: existingPhoneLead.status as LeadStatus,
            assigneeName: existingPhoneLead.assignedUser?.user.name ?? null,
          });
        }
        throw AppError.duplicateLead(OUT_OF_SCOPE_DUPLICATE_MESSAGE);
      }
      duplicateOfLeadId = existingPhoneLead.id;
    }
  }

  const cleanEmail = trimOrNull(input.email);
  let possibleDuplicate = false;
  if (!duplicateOfLeadId && cleanEmail) {
    const emailMatch = await tx.lead.findFirst({
      where: { archivedAt: null, email: cleanEmail },
      select: { id: true },
    });
    possibleDuplicate = emailMatch !== null;
  }

  // Atomic counter upsert + increment so missing counter rows are created cleanly and concurrent creates serialize.
  const counterRows = await tx.$queryRaw<{ value: bigint }[]>`
    INSERT INTO tenant_counters (tenant_id, key, value)
    VALUES (
      ${ctx.tenantId}::uuid,
      'lead_number',
      COALESCE((SELECT max(lead_number) FROM leads WHERE tenant_id = ${ctx.tenantId}::uuid), 0) + 1
    )
    ON CONFLICT (tenant_id, key)
    DO UPDATE SET value = tenant_counters.value + 1
    RETURNING value
  `;
  const leadNumber = counterRows[0]?.value;
  if (leadNumber === undefined) {
    throw AppError.internal("Failed to allocate lead number.");
  }

  const now = opts.now ?? new Date();
  const leadId = opts.leadId ?? uuidv7();
  const assignedUserId =
    opts.assignedUserId !== undefined ? opts.assignedUserId : ctx.roleKey === "salesperson" ? ctx.membershipId : null;
  const cleanMessage = trimOrNull(input.message);

  await tx.lead.create({
    data: {
      id: leadId,
      tenantId: ctx.tenantId,
      leadNumber,
      customerName: input.customerName.trim(),
      phoneRaw: input.phone.trim(),
      normalisedPhone: primaryPhone.e164,
      phoneValid: primaryPhone.valid,
      altPhoneRaw: altRaw,
      altNormalisedPhone: altPhone?.e164 ?? null,
      email: cleanEmail,
      city: trimOrNull(input.city),
      state: trimOrNull(input.state),
      interestedIn: trimOrNull(input.interestedIn),
      message: cleanMessage,
      sourceId: source.id,
      status: "new",
      assignedUserId,
      enquiryCount: 1,
      lastEnquiryAt: now,
      lastActivityAt: now,
      possibleDuplicate,
      duplicateOfLeadId,
      createdByUserId: ctx.userId,
      createdAt: now,
    },
  });

  await tx.leadEnquiry.create({
    data: {
      id: uuidv7(),
      tenantId: ctx.tenantId,
      leadId,
      sourceId: source.id,
      message: cleanMessage,
      receivedAt: now,
      createdAt: now,
    },
  });

  await tx.leadActivity.create({
    data: {
      id: uuidv7(),
      tenantId: ctx.tenantId,
      leadId,
      type: "created",
      actorUserId: ctx.userId,
      actorType: "user",
      data: { sourceName: source.name },
      createdAt: now,
    },
  });

  if (assignedUserId !== null) {
    await tx.leadAssignment.create({
      data: {
        id: uuidv7(),
        tenantId: ctx.tenantId,
        leadId,
        previousUserId: null,
        newUserId: assignedUserId,
        assignedByUserId: ctx.userId,
        method: "manual",
        createdAt: now,
      },
    });
    await tx.leadActivity.create({
      data: {
        id: uuidv7(),
        tenantId: ctx.tenantId,
        leadId,
        type: "assignment",
        actorUserId: ctx.userId,
        actorType: "user",
        data: { previousUserId: null, newUserId: assignedUserId, reason: "created_with_assignee" },
        createdAt: now,
      },
    });
  }

  if (!opts.skipAudit) {
    await audit(tx, {
      tenantId: ctx.tenantId,
      actorType: "user",
      actorUserId: ctx.userId,
      action: "lead.created",
      entityType: "lead",
      entityId: leadId,
      ip: opts.meta?.ip ?? null,
      userAgent: opts.meta?.userAgent ?? null,
      requestId: opts.meta?.requestId ?? null,
      // Field names only — never store lead PII in audit metadata (AGENTS.md / D-032).
      metadata: { fields: presentFieldNames(input), possibleDuplicate, forced: duplicateOfLeadId !== null },
    });

    if (duplicateOfLeadId !== null) {
      await audit(tx, {
        tenantId: ctx.tenantId,
        actorType: "user",
        actorUserId: ctx.userId,
        action: "lead.duplicate_forced",
        entityType: "lead",
        entityId: leadId,
        ip: opts.meta?.ip ?? null,
        userAgent: opts.meta?.userAgent ?? null,
        requestId: opts.meta?.requestId ?? null,
        metadata: { duplicateOfLeadId },
      });
    }
  }

  const created = await tx.lead.findUnique({ where: { id: leadId }, select: LEAD_SELECT });
  if (!created) throw AppError.internal("Created lead could not be loaded.");
  return toLeadDto(created, prefix);
}

export async function createLead(
  ctx: TenantAccess,
  input: LeadCreateBody,
  idempotencyKey: string | undefined,
  meta: RequestMeta,
): Promise<{ status: number; body: LeadDto }> {
  if (input.force && !ctx.permissions.includes("lead.create_despite_duplicate")) {
    throw AppError.forbidden("You do not have permission to create duplicate leads.");
  }

  return db.withTenant(ctx, (tx) =>
    runWithIdempotency(tx, {
      tenantId: ctx.tenantId,
      userId: ctx.userId,
      key: idempotencyKey,
      requestPayload: { route: "leads.create", input },
      createdStatus: 201,
      execute: () => insertLeadTx(tx, ctx, input, { meta }),
    }),
  );
}

export async function getLead(ctx: TenantAccess, id: string): Promise<LeadDto> {
  return db.withTenant(ctx, async (tx) => {
    await assertCan(tx, ctx, id);
    const [row, prefix] = await Promise.all([
      tx.lead.findUnique({ where: { id }, select: LEAD_SELECT }),
      prefixForTenant(tx, ctx.tenantId),
    ]);
    if (!row) throw AppError.notFound();
    return toLeadDto(row, prefix);
  });
}
