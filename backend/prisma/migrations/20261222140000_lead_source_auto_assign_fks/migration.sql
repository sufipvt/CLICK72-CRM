-- Step 1.2 (D-026): lead sources point their auto-assign target at a team or a membership of the SAME business.
-- The service checks this through withTenant; these composite FKs are the backstop. Both columns are NULL in
-- every existing row, so nothing needs backfilling. RESTRICT: a team or membership in use cannot be deleted.

-- AddForeignKey
ALTER TABLE "lead_sources" ADD CONSTRAINT "lead_sources_tenant_id_auto_assign_team_id_fkey" FOREIGN KEY ("tenant_id", "auto_assign_team_id") REFERENCES "teams"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lead_sources" ADD CONSTRAINT "lead_sources_tenant_id_auto_assign_user_id_fkey" FOREIGN KEY ("tenant_id", "auto_assign_user_id") REFERENCES "tenant_users"("tenant_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
