-- D-023: the three system roles every business uses (tenant_id NULL).
-- They come from a migration because c72_app may not insert a role without a tenant (policy roles_insert),
-- and because production needs them too, not only seeded databases.
-- Permissions are copied from shared/src/permissions.ts (SYSTEM_ROLE_PERMISSIONS). When that table changes,
-- add a new migration that updates these rows; tests/system-roles.test.ts fails until both match.
INSERT INTO "roles" ("id", "tenant_id", "key", "name", "permissions", "is_system") VALUES
  (
    '019b0000-0000-7000-8000-000000000001', NULL, 'owner', 'Owner',
    ARRAY[
      'dashboard.view_business',
      'lead.create',
      'lead.view',
      'lead.update_fields',
      'lead.update_status',
      'lead.reopen',
      'lead.assign',
      'lead.reassign',
      'lead.bulk_assign',
      'lead.archive',
      'lead.restore',
      'lead.create_despite_duplicate',
      'activity.create',
      'followup.create',
      'followup.update',
      'followup.complete',
      'followup.cancel',
      'user.view',
      'user.invite',
      'user.deactivate',
      'user.change_role',
      'team.manage',
      'report.view',
      'export.leads',
      'integration.manage',
      'settings.manage',
      'billing.manage',
      'audit.view'
    ]::text[],
    true
  ),
  (
    '019b0000-0000-7000-8000-000000000002', NULL, 'manager', 'Manager',
    ARRAY[
      'dashboard.view_business',
      'lead.create',
      'lead.view',
      'lead.update_fields',
      'lead.update_status',
      'lead.reopen',
      'lead.assign',
      'lead.reassign',
      'lead.bulk_assign',
      'lead.create_despite_duplicate',
      'activity.create',
      'followup.create',
      'followup.update',
      'followup.complete',
      'followup.cancel',
      'user.view',
      'report.view',
      'audit.view'
    ]::text[],
    true
  ),
  (
    '019b0000-0000-7000-8000-000000000003', NULL, 'salesperson', 'Salesperson',
    ARRAY[
      'lead.create',
      'lead.view',
      'lead.update_fields',
      'lead.update_status',
      'activity.create',
      'followup.create',
      'followup.update',
      'followup.complete',
      'followup.cancel'
    ]::text[],
    true
  )
ON CONFLICT DO NOTHING;
