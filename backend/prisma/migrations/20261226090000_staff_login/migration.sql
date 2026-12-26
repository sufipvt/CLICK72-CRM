-- Step 1.6 (D-030): staff login with a mandatory code. Platform tables: no tenant_id, no RLS.
-- c72_platform already has SELECT/INSERT/UPDATE on platform_admins and platform_sessions and SELECT/INSERT on
-- platform_audit_logs (20261213144104), so no grants are needed.

-- AlterTable
ALTER TABLE "platform_admins" ADD COLUMN "failed_login_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "locked_until" TIMESTAMPTZ,
ADD COLUMN "mfa_last_step" BIGINT;

-- AlterTable
ALTER TABLE "platform_sessions" ADD COLUMN "mfa_failed_count" INTEGER NOT NULL DEFAULT 0;

-- A failed login for an email no staff member has is recorded too, with no actor (only the email's hash).
ALTER TABLE "platform_audit_logs" ALTER COLUMN "platform_admin_id" DROP NOT NULL;
