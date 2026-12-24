-- Step 1.4 (D-028): invitations.
--
-- 1. sent_at: the auth-email worker marks an invite email as sent, so running the same job twice sends one
--    email (same rule as email_verifications / password_resets, D-027). NULL until the provider accepted it.
--
-- 2. Public lookup/accept by token. invitations is a tenant table, so with no tenant chosen RLS hides every
--    row and a token alone can't find its business. One narrow way in, the same pattern as
--    tenant_users_self_select (D-024): with NO tenant set, c72_app may read the one invitation whose
--    token_hash equals app.invite_token_hash (hex). The service reads only tenant_id that way; everything
--    else runs inside db.withTenant(that tenant) under tenant_isolation. A missing or empty setting gives
--    NULL, which matches nothing. Inside withTenant (app.tenant_id set) this policy never applies.
--
-- 3. c72_app may DELETE team_members rows. Deactivating a member removes them from their teams, and
--    PUT /teams/{id}/members replaces a team's list. Both run through db.withTenant, so the existing
--    tenant_isolation policy limits the delete to the caller's business. The worker never needs it, and no
--    other table gets DELETE.

-- AlterTable
ALTER TABLE "invitations" ADD COLUMN "sent_at" TIMESTAMPTZ;

CREATE OR REPLACE FUNCTION app_invite_token_hash() RETURNS bytea
  LANGUAGE sql STABLE AS $$
    SELECT decode(nullif(current_setting('app.invite_token_hash', true), ''), 'hex')
  $$;

CREATE POLICY invitations_token_select ON "invitations" FOR SELECT TO c72_app
  USING (app_tenant_id() IS NULL AND "token_hash" = app_invite_token_hash());

GRANT DELETE ON "team_members" TO c72_app;
