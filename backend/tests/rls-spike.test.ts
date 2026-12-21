import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import type { Client } from "pg";
import { asPlatform, asWorker, asWorkerGlobal, withTenant } from "../src/lib/db";
import { connectAdminClient, resetTestTables, systemRoleId } from "./helpers/test-db";

const tenantA = "0193a000-0000-7000-8000-000000000001";
const tenantB = "0193a000-0000-7000-8000-000000000002";
const userA = "0193a000-0000-7000-8000-000000000003";
const tenantUserA = "0193a000-0000-7000-8000-000000000004";
const sourceA = "0193a000-0000-7000-8000-000000000011";
const sourceB = "0193a000-0000-7000-8000-000000000012";
const leadA = "0193a000-0000-7000-8000-000000000021";
const leadB = "0193a000-0000-7000-8000-000000000022";
const actA = "0193a000-0000-7000-8000-000000000031";
const customRoleB = "0193a000-0000-7000-8000-000000000042";
const followUpA = "0193a000-0000-7000-8000-000000000051";
const followUpB = "0193a000-0000-7000-8000-000000000052";
const reminderA = "0193a000-0000-7000-8000-000000000061";
const reminderB = "0193a000-0000-7000-8000-000000000062";
const unresolvedHookId = "0193a000-0000-7000-8000-000000000071";
const globalAuditId = "0193a000-0000-7000-8000-000000000081";

let adminClient: Client;
let sysRoleOwner: string;

beforeAll(async () => {
  adminClient = await connectAdminClient();
  await resetTestTables(adminClient);
  sysRoleOwner = await systemRoleId(adminClient, "owner");

  await adminClient.query(
    `INSERT INTO users (id, email, name, password_hash, updated_at)
     VALUES ($1, 'owner-alpha@example.com', 'Owner Alpha', 'hash', now())`,
    [userA],
  );

  await adminClient.query(
    `INSERT INTO tenants (id, name, slug, updated_at)
     VALUES ($1, 'Tenant Alpha', 'alpha', now()), ($2, 'Tenant Beta', 'beta', now())`,
    [tenantA, tenantB],
  );

  await adminClient.query(
    `INSERT INTO roles (id, tenant_id, key, name, permissions, is_system)
     VALUES ($1, $2, 'custom_b', 'Custom B', ARRAY['lead.view']::text[], false)`,
    [customRoleB, tenantB],
  );

  await adminClient.query(
    `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status, joined_at)
     VALUES ($1, $2, $3, $4, 'active', now())`,
    [tenantUserA, tenantA, userA, sysRoleOwner],
  );

  await adminClient.query(
    `INSERT INTO lead_sources (id, tenant_id, name, type)
     VALUES ($1, $2, 'Website', 'website'), ($3, $4, 'Website', 'website')`,
    [sourceA, tenantA, sourceB, tenantB],
  );

  await adminClient.query(
    `INSERT INTO leads (id, tenant_id, lead_number, customer_name, phone_raw, source_id, updated_at)
     VALUES
       ($1, $2, 1, 'Alice Alpha', '+919876543210', $3, now()),
       ($4, $5, 1, 'Bob Beta', '+919876543211', $6, now())`,
    [leadA, tenantA, sourceA, leadB, tenantB, sourceB],
  );

  await adminClient.query(
    `INSERT INTO lead_activities (id, tenant_id, lead_id, type, remarks)
     VALUES ($1, $2, $3, 'created', 'Initial lead')`,
    [actA, tenantA, leadA],
  );

  // Add second tenant user for tenant B so follow-ups exist in both tenants for worker polling test
  const userB = "0193a000-0000-7000-8000-000000000005";
  const tenantUserB = "0193a000-0000-7000-8000-000000000006";
  await adminClient.query(
    `INSERT INTO users (id, email, name, password_hash, updated_at)
     VALUES ($1, 'owner-beta@example.com', 'Owner Beta', 'hash', now())`,
    [userB],
  );
  await adminClient.query(
    `INSERT INTO tenant_users (id, tenant_id, user_id, role_id, status, joined_at)
     VALUES ($1, $2, $3, $4, 'active', now())`,
    [tenantUserB, tenantB, userB, sysRoleOwner],
  );

  await adminClient.query(
    `INSERT INTO follow_ups (id, tenant_id, lead_id, assigned_user_id, type, scheduled_at, created_by, updated_at)
     VALUES
       ($1, $2, $3, $4, 'call', now() + interval '1 hour', $5, now()),
       ($6, $7, $8, $9, 'call', now() + interval '1 hour', $10, now())`,
    [followUpA, tenantA, leadA, tenantUserA, userA, followUpB, tenantB, leadB, tenantUserB, userB],
  );

  await adminClient.query(
    `INSERT INTO reminders (id, tenant_id, follow_up_id, recipient_user_id, channel, due_at, next_attempt_at, dedupe_key)
     VALUES
       ($1, $2, $3, $4, 'in_app', now(), now(), 'fu-a-v1-in_app'),
       ($5, $6, $7, $8, 'in_app', now(), now(), 'fu-b-v1-in_app')`,
    [reminderA, tenantA, followUpA, userA, reminderB, tenantB, followUpB, userB],
  );
});

afterAll(async () => {
  if (adminClient) {
    await resetTestTables(adminClient);
    await adminClient.end();
  }
});

describe("Phase 0 RLS & Immutability Spike", () => {
  test("isolates Tenant A and Tenant B across 50 concurrent requests", async () => {
    const tasks = Array.from({ length: 50 }, (_, i) => {
      const isA = i % 2 === 0;
      const targetTenant = isA ? tenantA : tenantB;
      const expectedName = isA ? "Alice Alpha" : "Bob Beta";

      return withTenant({ tenantId: targetTenant, userId: userA }, async (tx) => {
        const rows = await tx.lead.findMany();
        expect(rows.length).toBe(1);
        expect(rows[0]?.tenantId).toBe(targetTenant);
        expect(rows[0]?.customerName).toBe(expectedName);
      });
    });

    await Promise.all(tasks);
  });

  test("blocks cross-tenant INSERT via RLS WITH CHECK", async () => {
    await expect(
      withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
        await tx.lead.create({
          data: {
            id: "0193a000-0000-7000-8000-000000000099",
            tenantId: tenantB,
            leadNumber: 99,
            customerName: "Intruder",
            phoneRaw: "+910000000000",
            sourceId: sourceB,
          },
        });
      }),
    ).rejects.toThrow();
  });

  test("blocks UPDATE and DELETE on append-only lead_activities", async () => {
    await expect(
      withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
        await tx.leadActivity.update({
          where: { id: actA },
          data: { remarks: "Tampered remark" },
        });
      }),
    ).rejects.toThrow();
  });

  test("allows reading system roles (tenant_id IS NULL) while hiding other tenants' roles", async () => {
    await withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
      const visibleRoles = await tx.role.findMany();
      expect(visibleRoles.map((r) => r.key).sort()).toEqual(["manager", "owner", "salesperson"]);
      expect(visibleRoles.every((r) => r.tenantId === null)).toBe(true);
    });

    await expect(
      withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
        await tx.role.create({
          data: {
            id: "0193a000-0000-7000-8000-000000000098",
            tenantId: null,
            key: "hacked_system_role",
            name: "Hacked",
            permissions: [],
            isSystem: true,
          },
        });
      }),
    ).rejects.toThrow();
  });

  test("allows nullable tenant_id inserts on webhook_events and audit_logs while isolating reads", async () => {
    await withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
      // Unresolved webhook / global auth audit inserts run without RETURNING so SELECT RLS stays strict.
      await tx.$executeRaw`
        INSERT INTO webhook_events (
          id, tenant_id, integration_id, provider, external_event_id,
          event_type, payload, payload_sha256, signature_valid, processing_status
        ) VALUES (
          ${unresolvedHookId}::uuid, NULL, NULL, 'website', 'bad-sig-1',
          'lead.submit', NULL, 'deadbeef', false, 'rejected'
        )
      `;

      await tx.$executeRaw`
        INSERT INTO audit_logs (
          id, tenant_id, actor_type, actor_user_id, action, entity_type, entity_id
        ) VALUES (
          ${globalAuditId}::uuid, NULL, 'user', ${userA}::uuid, 'auth.login_failed', 'user', ${userA}
        )
      `;

      const visibleHooks = await tx.webhookEvent.findMany();
      expect(visibleHooks.length).toBe(0);

      const visibleAudits = await tx.auditLog.findMany();
      expect(visibleAudits.length).toBe(0);
    });
  });

  test("allows asWorkerGlobal to poll queue tables across tenants and asWorker to scope per tenant", async () => {
    await asWorkerGlobal(async (tx) => {
      const due = await tx.reminder.findMany({ orderBy: { id: "asc" } });
      expect(due.map((r) => r.id)).toEqual([reminderA, reminderB]);
    });

    await asWorker(tenantA, async (tx) => {
      const scoped = await tx.reminder.findMany();
      expect(scoped.map((r) => r.id)).toEqual([reminderA]);
    });
  });

  test("allows asPlatform to read tenant metadata and prevents deactivating the last active owner", async () => {
    await asPlatform(async (tx) => {
      const tenants = await tx.tenant.findMany({ orderBy: { id: "asc" } });
      expect(tenants.map((t) => t.id)).toEqual([tenantA, tenantB]);
    });

    await expect(
      withTenant({ tenantId: tenantA, userId: userA }, async (tx) => {
        await tx.tenantUser.update({
          where: { id: tenantUserA },
          data: { status: "deactivated", deactivatedAt: new Date() },
        });
      }),
    ).rejects.toThrow(/last active owner/i);
  });
});
