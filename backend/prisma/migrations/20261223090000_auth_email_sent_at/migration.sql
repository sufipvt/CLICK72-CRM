-- Step 1.3 (D-027): the auth-email worker marks a token's email as sent, so running the same job twice
-- sends one email. NULL until the provider accepted it. Identity tables: no tenant_id, no RLS.

-- AlterTable
ALTER TABLE "email_verifications" ADD COLUMN "sent_at" TIMESTAMPTZ;

-- AlterTable
ALTER TABLE "password_resets" ADD COLUMN "sent_at" TIMESTAMPTZ;
