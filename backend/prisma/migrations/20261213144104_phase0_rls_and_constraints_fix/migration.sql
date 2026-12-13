-- ============================================================================
-- PHASE 0 FIXES: CHECK CONSTRAINTS, INDEXES, TRIGGERS, RLS & ROLE GRANTS
-- ============================================================================

-- 1. CHECK constraints (docs/03-data-model.md)
ALTER TABLE "tenants"
  ADD CONSTRAINT "tenants_status_check"
  CHECK ("status" IN ('trial', 'active', 'past_due', 'read_only', 'suspended', 'closed'));

ALTER TABLE "users"
  ADD CONSTRAINT "users_status_check"
  CHECK ("status" IN ('active', 'locked', 'disabled'));

ALTER TABLE "platform_admins"
  ADD CONSTRAINT "platform_admins_role_check"
  CHECK ("role" IN ('superadmin', 'support', 'billing_ops')),
  ADD CONSTRAINT "platform_admins_status_check"
  CHECK ("status" IN ('active', 'disabled'));

ALTER TABLE "support_grants"
  ADD CONSTRAINT "support_grants_scope_check"
  CHECK ("scope" IN ('read', 'read_write'));

ALTER TABLE "tenant_users"
  ADD CONSTRAINT "tenant_users_status_check"
  CHECK ("status" IN ('invited', 'active', 'deactivated'));

ALTER TABLE "lead_sources"
  ADD CONSTRAINT "lead_sources_type_check"
  CHECK ("type" IN ('manual', 'website', 'google_ads', 'meta', 'zapier', 'import', 'other')),
  ADD CONSTRAINT "lead_sources_status_check"
  CHECK ("status" IN ('active', 'inactive')),
  ADD CONSTRAINT "lead_sources_auto_assign_mode_check"
  CHECK ("auto_assign_mode" IN ('none', 'round_robin', 'fixed_user'));

ALTER TABLE "leads"
  ADD CONSTRAINT "leads_status_check"
  CHECK ("status" IN ('new', 'pending', 'won', 'lost')),
  ADD CONSTRAINT "leads_lost_reason_required_check"
  CHECK ("status" <> 'lost' OR "lost_reason_id" IS NOT NULL),
  ADD CONSTRAINT "leads_won_at_required_check"
  CHECK ("status" <> 'won' OR "won_at" IS NOT NULL),
  ADD CONSTRAINT "leads_customer_name_not_blank_check"
  CHECK (length(btrim("customer_name")) > 0);

ALTER TABLE "lead_activities"
  ADD CONSTRAINT "lead_activities_call_outcome_check"
  CHECK (
    "call_outcome" IS NULL OR "call_outcome" IN (
      'connected', 'not_answered', 'busy', 'switched_off',
      'invalid_number', 'call_back_requested', 'not_interested', 'other'
    )
  ),
  ADD CONSTRAINT "lead_activities_call_requires_outcome_check"
  CHECK ("type" <> 'call' OR "call_outcome" IS NOT NULL),
  ADD CONSTRAINT "lead_activities_actor_type_check"
  CHECK ("actor_type" IN ('user', 'system', 'integration', 'platform_support'));

ALTER TABLE "lead_assignments"
  ADD CONSTRAINT "lead_assignments_method_check"
  CHECK ("method" IN ('manual', 'bulk', 'auto_round_robin', 'auto_fixed', 'deactivation_handover'));

ALTER TABLE "follow_ups"
  ADD CONSTRAINT "follow_ups_type_check"
  CHECK ("type" IN ('call', 'meeting', 'whatsapp', 'email', 'other')),
  ADD CONSTRAINT "follow_ups_status_check"
  CHECK ("status" IN ('scheduled', 'reminder_sent', 'completed', 'rescheduled', 'cancelled'));

ALTER TABLE "reminders"
  ADD CONSTRAINT "reminders_channel_check"
  CHECK ("channel" IN ('in_app', 'email')),
  ADD CONSTRAINT "reminders_status_check"
  CHECK ("status" IN ('pending', 'sending', 'sent', 'late', 'failed', 'cancelled'));

ALTER TABLE "integrations"
  ADD CONSTRAINT "integrations_provider_check"
  CHECK ("provider" IN ('website', 'google_ads', 'meta', 'zapier')),
  ADD CONSTRAINT "integrations_connection_status_check"
  CHECK ("connection_status" IN ('active', 'paused', 'error', 'expired', 'revoked'));

ALTER TABLE "webhook_events"
  ADD CONSTRAINT "webhook_events_processing_status_check"
  CHECK ("processing_status" IN ('received', 'processing', 'processed', 'duplicate', 'rejected', 'failed', 'dead'));

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "subscriptions_billing_cycle_check"
  CHECK ("billing_cycle" IN ('monthly', 'yearly')),
  ADD CONSTRAINT "subscriptions_status_check"
  CHECK ("status" IN ('trialing', 'active', 'past_due', 'halted', 'cancelled', 'expired'));

ALTER TABLE "audit_logs"
  ADD CONSTRAINT "audit_logs_actor_type_check"
  CHECK ("actor_type" IN ('user', 'system', 'platform_support', 'integration'));

-- 2. GIN trigram & partial indexes (docs/03-data-model.md)
CREATE INDEX "leads_name_trgm_idx" ON "leads" USING gin ("customer_name" gin_trgm_ops);
CREATE INDEX "leads_phone_sfx_idx" ON "leads" ("tenant_id", right("normalised_phone", 10)) WHERE "normalised_phone" IS NOT NULL;
CREATE INDEX "leads_won_idx" ON "leads" ("tenant_id", "won_at") WHERE "status" = 'won';
CREATE INDEX "leads_active_phone_idx" ON "leads" ("tenant_id", "normalised_phone") WHERE "archived_at" IS NULL;
CREATE INDEX "leads_active_email_idx" ON "leads" ("tenant_id", "email") WHERE "email" IS NOT NULL;
CREATE INDEX "leads_active_list_idx" ON "leads" ("tenant_id", "created_at" DESC, "id" DESC) WHERE "archived_at" IS NULL;
CREATE INDEX "leads_active_status_idx" ON "leads" ("tenant_id", "status", "created_at" DESC) WHERE "archived_at" IS NULL;
CREATE INDEX "sessions_active_user_idx" ON "sessions" ("user_id") WHERE "revoked_at" IS NULL;
CREATE UNIQUE INDEX "invitations_open_email_uidx" ON "invitations" ("tenant_id", "email") WHERE "accepted_at" IS NULL AND "revoked_at" IS NULL;
CREATE INDEX "follow_ups_open_sched_idx" ON "follow_ups" ("tenant_id", "scheduled_at") WHERE "status" IN ('scheduled', 'reminder_sent');
CREATE INDEX "reminders_pending_idx" ON "reminders" ("status", "next_attempt_at") WHERE "status" IN ('pending', 'sending');

-- 3. updated_at maintenance triggers
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END
$$;

CREATE TRIGGER trg_users_updated_at BEFORE UPDATE ON "users" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_tenants_updated_at BEFORE UPDATE ON "tenants" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_leads_updated_at BEFORE UPDATE ON "leads" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_follow_ups_updated_at BEFORE UPDATE ON "follow_ups" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_integrations_updated_at BEFORE UPDATE ON "integrations" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_subscriptions_updated_at BEFORE UPDATE ON "subscriptions" FOR EACH ROW EXECUTE FUNCTION set_updated_at();
CREATE TRIGGER trg_feature_flags_updated_at BEFORE UPDATE ON "feature_flags" FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- 4. Last active owner protection trigger on tenant_users
CREATE OR REPLACE FUNCTION prevent_last_owner_loss() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  old_is_owner boolean;
  new_is_owner boolean;
  remaining_owners int;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'active' THEN
    SELECT (r.key = 'owner') INTO old_is_owner FROM roles r WHERE r.id = OLD.role_id;
    IF old_is_owner THEN
      SELECT (r.key = 'owner') INTO new_is_owner FROM roles r WHERE r.id = NEW.role_id;
      IF NEW.status <> 'active' OR NOT COALESCE(new_is_owner, false) THEN
        SELECT count(*) INTO remaining_owners
        FROM tenant_users tu
        JOIN roles r ON r.id = tu.role_id
        WHERE tu.tenant_id = OLD.tenant_id
          AND tu.id <> OLD.id
          AND tu.status = 'active'
          AND r.key = 'owner';
        IF remaining_owners = 0 THEN
          RAISE EXCEPTION 'Cannot deactivate or demote the last active owner of tenant %', OLD.tenant_id;
        END IF;
      END IF;
    END IF;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' AND OLD.status = 'active' THEN
    SELECT (r.key = 'owner') INTO old_is_owner FROM roles r WHERE r.id = OLD.role_id;
    IF old_is_owner THEN
      SELECT count(*) INTO remaining_owners
      FROM tenant_users tu
      JOIN roles r ON r.id = tu.role_id
      WHERE tu.tenant_id = OLD.tenant_id
        AND tu.id <> OLD.id
        AND tu.status = 'active'
        AND r.key = 'owner';
      IF remaining_owners = 0 THEN
        RAISE EXCEPTION 'Cannot remove the last active owner of tenant %', OLD.tenant_id;
      END IF;
    END IF;
    RETURN OLD;
  END IF;
  RETURN COALESCE(NEW, OLD);
END
$$;

CREATE TRIGGER trg_prevent_last_owner_loss
  BEFORE UPDATE OR DELETE ON "tenant_users"
  FOR EACH ROW EXECUTE FUNCTION prevent_last_owner_loss();

-- 5. RLS fixes: roles, webhook_events, audit_logs, worker queue tables, platform role
DROP POLICY IF EXISTS tenant_isolation ON "roles";
CREATE POLICY roles_select ON "roles" FOR SELECT TO c72_app, c72_worker
  USING ("tenant_id" IS NULL OR "tenant_id" = app_tenant_id());
CREATE POLICY roles_insert ON "roles" FOR INSERT TO c72_app, c72_worker
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY roles_update ON "roles" FOR UPDATE TO c72_app, c72_worker
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY roles_delete ON "roles" FOR DELETE TO c72_app, c72_worker
  USING ("tenant_id" = app_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON "webhook_events";
CREATE POLICY webhook_events_app_select ON "webhook_events" FOR SELECT TO c72_app
  USING ("tenant_id" = app_tenant_id());
CREATE POLICY webhook_events_app_insert ON "webhook_events" FOR INSERT TO c72_app
  WITH CHECK ("tenant_id" IS NULL OR "tenant_id" = app_tenant_id());
CREATE POLICY webhook_events_app_update ON "webhook_events" FOR UPDATE TO c72_app
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY webhook_events_worker_all ON "webhook_events" FOR ALL TO c72_worker
  USING (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id())
  WITH CHECK (app_tenant_id() IS NULL OR "tenant_id" IS NULL OR "tenant_id" = app_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON "audit_logs";
CREATE POLICY audit_logs_select ON "audit_logs" FOR SELECT TO c72_app, c72_worker
  USING ("tenant_id" = app_tenant_id());
CREATE POLICY audit_logs_insert ON "audit_logs" FOR INSERT TO c72_app, c72_worker
  WITH CHECK ("tenant_id" IS NULL OR "tenant_id" = app_tenant_id());
CREATE POLICY audit_logs_platform_select ON "audit_logs" FOR SELECT TO c72_platform
  USING (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id());
CREATE POLICY audit_logs_platform_insert ON "audit_logs" FOR INSERT TO c72_platform
  WITH CHECK ("tenant_id" IS NULL OR "tenant_id" = app_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON "reminders";
CREATE POLICY reminders_app_all ON "reminders" FOR ALL TO c72_app
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY reminders_worker_all ON "reminders" FOR ALL TO c72_worker
  USING (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id())
  WITH CHECK (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON "exports";
CREATE POLICY exports_app_all ON "exports" FOR ALL TO c72_app
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY exports_worker_all ON "exports" FOR ALL TO c72_worker
  USING (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id())
  WITH CHECK (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id());

DROP POLICY IF EXISTS tenant_isolation ON "integrations";
CREATE POLICY integrations_app_all ON "integrations" FOR ALL TO c72_app
  USING ("tenant_id" = app_tenant_id())
  WITH CHECK ("tenant_id" = app_tenant_id());
CREATE POLICY integrations_worker_all ON "integrations" FOR ALL TO c72_worker
  USING (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id())
  WITH CHECK (app_tenant_id() IS NULL OR "tenant_id" = app_tenant_id());

-- 6. Platform role grants & RLS policies
GRANT SELECT, INSERT, UPDATE ON
  "platform_admins", "platform_sessions", "support_grants", "announcements", "feature_flags", "plans"
  TO c72_platform;
GRANT SELECT, INSERT ON "platform_audit_logs", "audit_logs" TO c72_platform;
GRANT SELECT, UPDATE ON "tenants", "subscriptions" TO c72_platform;

CREATE POLICY tenants_platform_read ON "tenants" FOR SELECT TO c72_platform USING (true);
CREATE POLICY tenants_platform_update ON "tenants" FOR UPDATE TO c72_platform USING (true) WITH CHECK (true);
CREATE POLICY subscriptions_platform_read ON "subscriptions" FOR SELECT TO c72_platform USING (true);
CREATE POLICY subscriptions_platform_update ON "subscriptions" FOR UPDATE TO c72_platform USING (true) WITH CHECK (true);
CREATE POLICY support_grants_platform_all ON "support_grants" FOR ALL TO c72_platform USING (true) WITH CHECK (true);
