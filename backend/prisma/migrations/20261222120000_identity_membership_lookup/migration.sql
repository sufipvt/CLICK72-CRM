-- Step 1.1 (D-024): let a signed-in user find their own memberships before any tenant is chosen.
--
-- GET /me needs the tenant ids a user belongs to, but tenant_users only shows rows for the tenant in
-- app.tenant_id. This policy adds one narrow way in: with NO tenant set (db.asIdentity), the c72_app role
-- may read the rows whose user_id is app.user_id. Everything else about the business (name, role,
-- permissions) is then read per tenant through db.withTenant, under the normal tenant_isolation policy.
-- Inside withTenant (app.tenant_id set) this policy never applies, so tenant isolation is unchanged.

CREATE OR REPLACE FUNCTION app_user_id() RETURNS uuid
  LANGUAGE sql STABLE AS $$
    SELECT nullif(current_setting('app.user_id', true), '')::uuid
  $$;

CREATE POLICY tenant_users_self_select ON "tenant_users" FOR SELECT TO c72_app
  USING (app_tenant_id() IS NULL AND "user_id" = app_user_id());
