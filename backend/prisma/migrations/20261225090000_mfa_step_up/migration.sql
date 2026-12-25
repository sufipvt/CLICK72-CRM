-- Step 1.5 (D-029): two-step login, step-up and session security. Identity tables: no tenant_id, no RLS.
-- users.mfa_last_step: the last accepted TOTP time step, so a code can't be used twice (replay protection).
-- sessions.step_up_at: when this session last proved itself for a sensitive action (valid 5 minutes).
-- sessions.mfa_failed_count: wrong codes on this session; the 5th revokes it.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "mfa_last_step" BIGINT;

-- AlterTable
ALTER TABLE "sessions" ADD COLUMN "step_up_at" TIMESTAMPTZ,
ADD COLUMN "mfa_failed_count" INTEGER NOT NULL DEFAULT 0;
