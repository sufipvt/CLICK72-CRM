# Click 72 CRM — History

A running record of rules, decisions and the reasons behind them. Newest entries at the bottom of each section. Update this file whenever a decision is made, changed, or a rule is added — in the same PR as the change. Plan itself: [`backendPlan.md`](backendPlan.md). Where the plan and this file disagree, this file wins.

Format: **ID — decision.** *Why.* Status (`Proposed` = our choice, owner may overturn · `Accepted` = owner agreed · `Superseded by D-xxx`).

## Working rules
| # | Rule | Source |
|---|------|--------|
| R-1 | Plan first in `backendPlan.md`; **no code or migrations until the owner approves the plan** | 2026-12-02 |
| R-2 | Work phase by phase, one at a time, each only on the owner's go-ahead (BP §19.1) | 2026-12-02 |
| R-3 | Update the OpenAPI docs (`docs/openapi.json` + frontend types via `bun run gen:api`) whenever routes change | 2026-12-02 |
| R-4 | Keep this `history.md` current with important discussions, rules and decisions | 2026-12-02 |
| R-5 | The Blueprint is the requirement. Any deviation is written in "Blueprint deviations" below with the owner's approval | 2026-12-02 |
| R-6 | Nothing from the Blueprint's V1 exclusions (BP §2.2) is built without written approval | 2026-12-02 |
| R-7 | Every PR is reviewed by the other developer; no one merges their own work | 2026-12-02 |
| R-8 | Docs change in the same PR as the code they describe (schema → docs/03, routes → OpenAPI + docs/05) | 2026-12-02 |
| R-9 | This is a standalone product: no code, data or infrastructure shared with any other project | 2026-12-02 |

## Decisions

### Team decisions (2026-12-02)
- **D-000 — PostgreSQL is the database; the CRM gets its own domain and servers (`app.`, `admin.`, `api.click72.com`).** Matches BP §6.1/§7 and BP §12 domain structure. *Accepted (team).*
- **D-001 — Stack: Bun, TypeScript, Prisma 7 + Postgres, Redis + BullMQ, pino, OpenAPI-first, Vite + React.** Both developers already know it well, which matters with a two-person team. The Blueprint suggests Node + NestJS/Express "or an approved alternative" (BP §5.1, §6.1). *Proposed — needs Click 72 approval (Q-02).*
- **D-002 — Hono with `@hono/zod-openapi` as the HTTP framework (not Elysia, not NestJS).** Zod schemas give validation and OpenAPI from one definition; Hono's middleware model fits per-tenant guards (`/t/:tenantId/*`); it also runs on Node if we ever need to leave Bun. *Proposed.*
- **D-003 — Redis + BullMQ for background jobs; a separate worker process.** Blueprint §6.1 suggests it; repeatable jobs, delays, retries with backoff, deterministic job ids. Supersedes the earlier pg-boss idea. *Proposed.*
- **D-004 — Keep Postgres Row-Level Security under the application checks.** A multi-business CRM's worst failure is one business seeing another's leads (BP §3, M2 "critical requirement"). App checks alone fail open when a query forgets the filter; RLS returns zero rows instead. Every tenant query runs in `withTenant`, which does `SET LOCAL app.tenant_id`. Composite FKs `(tenant_id, id)` stop cross-tenant references. Must be proven by a spike in Phase 0. *Proposed.*
- **D-005 — The tenant id is in the URL (`/api/v1/t/{tenantId}/…`) and checked against the user's membership on every request.** A person in two businesses just switches URL, no session state to keep in sync. Non-member → 404 (can't probe ids); member without permission → 403. Tenant ids in bodies/queries are never trusted. Supersedes "active tenant on the session". *Proposed.*
- **D-006 — Database first, queue second.** Rows (reminders, webhook events, deliveries) are committed first; jobs are added after commit with `queueWithin()` (2 s cap, never blocks or fails the request); job ids are deterministic so re-adding is a no-op; a reconciler every minute re-queues anything still pending. *Why:* BullMQ lives in Redis, so it can't join a Postgres transaction; this keeps "saved but never processed" impossible and survives Redis loss. *Proposed.*
- **D-007 — One error envelope: `{ error: { code, message, fields?, requestId } }`.** Simple for the frontend to render; `fields` carries per-field messages for forms (422). Supersedes RFC 9457. *Proposed.*
- **D-008 — Opaque sessions stored in Postgres; frontends reach the API same-origin through Caddy.** Instant revocation (deactivated employee, password change, suspension — BP §8.7); only a peppered hash is stored. Caddy proxies `app.click72.com/api/*` and `admin.click72.com/api/*` to the API so the cookie is first-party with `SameSite=Lax`, and CORS stays closed. Writes also need `X-C72-Client: 1` + allowed `Origin` (a cross-site form can't set that header). Sessions are in Postgres, not Redis, so a Redis restart never logs everyone out. *Proposed.*
- **D-009 — Idempotency keys on creates** via a unique column plus a race fallback (unique violation → return the existing row). BP §15 "internet drops → avoid duplicate submission". *Proposed.*
- **D-010 — Rate limiting in Redis (fixed window, Lua), failing open when Redis is down — except login, which also uses DB counters (5 failures → 15-minute lock).** A cache outage must not take the CRM down, but brute-force protection must not disappear with it. *Proposed.* Login numbers corrected by D-024 (docs/04 §2.3).
- **D-011 — Frontends are Vite + React SPAs (customer app and admin app), not Next.js.** The CRM is behind a login, so server rendering adds nothing; static files served by Caddy are cheap and simple. *Proposed.*
- **D-012 — Click 72 Super Admin is a separate identity (`platform_admins`) and a separate app (`admin.click72.com`) with mandatory MFA; no default access to lead data, only time-boxed support grants approved by the business owner and audited.** BP §3.1 "support access must be permission-controlled, logged and auditable". *Proposed.*
- **D-013 — Follow-up "overdue" is derived (`scheduled_at < now()` and still open), not a stored status.** A stored status needs a job to flip it and drifts after downtime; derived can't be wrong. The API still exposes `isOverdue`. *Proposed.*
- **D-014 — Prisma schema split into one file per domain under `backend/prisma/schema/`; client generated into `backend/src/generated/prisma`.** ~30 tables; one file would be hard to review. *Proposed.*
- **D-015 — Modular monolith: one backend codebase with feature modules; API and worker are two processes from the same Docker image (plus a `migrate` role).** BP §6.1 "do not build unnecessary microservices". *Proposed.*
- **D-016 — Lead capture: Google Ads via its native lead-form webhook (no API developer token needed); Meta via Zapier/Pabbly in V1, direct integration in V1.1 after Meta approval.** BP §17 "do not let API approvals hold up the project". *Proposed.*
- **D-017 — Biome for lint/format, `tsc --noEmit` for types.** One fast tool for both. *Proposed.*
- **D-018 — Shared package `shared/` holds only framework-free code: enums, permission table, limits, error codes, phone/date helpers.** Backend Zod schemas are the API source of truth; the frontend gets types from OpenAPI (`openapi-typescript` + `openapi-fetch`), not by importing backend code. *Proposed.*
- **D-019 — No caching of private data: every API response is `Cache-Control: no-store`; no Redis/Caddy response cache behind a login.** CRM data is private and changes constantly; a cached response could show stale or another user's data. *Proposed.*

### Phase 0 hardening (2026-12-16)
- **D-020 — Runtime database roles get their passwords from the environment, never from a migration; the client IP is read from the right of `X-Forwarded-For`, and only behind a trusted proxy.** The init migration created `c72_app`, `c72_worker` and `c72_platform` with the password `devpassword`, so a deploy to staging or production would have created real logins with a password published in the repo. Migration `20261216080000_remove_default_role_passwords` sets them to `PASSWORD NULL`; `bun run --cwd backend db:role-passwords` (run by `db:migrate`, `db:deploy` and the test setup) sets each from the password inside `DATABASE_URL`, `DATABASE_URL_WORKER`, `DATABASE_URL_PLATFORM`. The rate limiter used the left-most `X-Forwarded-For` value, which the client writes, so anyone could dodge per-IP limits; `lib/client-ip.ts` now uses the socket address, or with `TRUST_PROXY_HOPS=1` (behind Caddy) the right-most entry (handbook §11). *Accepted (owner, backend review).*

- **D-021 — CORS stays closed; CSRF is the `X-C72-Client: 1` header plus an Origin allow-list on every write.** The handbook (§11) describes a CORS allow-list with credentials and the header value `web`; this repo keeps D-008 instead: the apps reach the API same-origin through Caddy (and Vite's dev proxy), so the API sends no `Access-Control-*` headers at all, and the browser therefore never lets another site send the custom header or read a response. `middleware/csrf.ts` rejects any POST/PUT/PATCH/DELETE under `/api/*` without `X-C72-Client: 1`, or whose `Origin` (when sent) is not in `APP_ORIGINS`, with 403 `FORBIDDEN`. `/api/v1/hooks/*` is exempt: webhooks prove themselves by signature (docs/04 §5). Login and register are covered too, which stops login CSRF. *Accepted (owner, backend review).*

### Team workflow (2026-12-16)
- **D-022 — One rules file for every agent: `AGENTS.md` at the root; `CLAUDE.md` only imports it; frontend-only rules live in `.agents/rules/`; work is tracked step by step in `STEPS.md` with one prompt per step in `docs/prompts/`.** Two people work with two different agents (owner: Claude Code; frontend developer: Antigravity with Gemini). Antigravity reads `AGENTS.md` and `.agents/rules/*.md` from the workspace; Claude Code reads `CLAUDE.md`, which pulls in `AGENTS.md` with `@AGENTS.md`. One file means the two agents never follow different rules. `STEPS.md` replaces the "each phase on the owner's go-ahead" wording of R-1/R-2 for day-to-day work: the plan is approved, and each step runs on its own branch and pull request, backend first, then the frontend step built against the merged `docs/openapi.json`. Every pull request is reviewed by the owner (R-7 as practised by this two-person team). *Accepted (owner).*

### Seed, first staff login, image (2026-12-22)
- **D-023 — System roles come from a migration; new-business defaults live in `shared/`; the seed only runs on local databases; the first super admin is made on the command line; one Dockerfile builds a slim runtime image and a separate `migrate` image.** *Accepted (backend developer).*
  - **System roles in a migration.** `c72_app` may not insert a role with `tenant_id NULL`, and production needs the three roles as much as a seeded database does. The rows copy `SYSTEM_ROLE_PERMISSIONS`; a test compares them, so a permission change without a migration fails CI.
  - **Defaults in `shared/src/defaults.ts`.** Registration (Phase 1) and the seed use the same lead sources and lost reasons, so demo businesses match real ones.
  - **Seed guard.** `db:seed` refuses `NODE_ENV=production` and any database that is not the compose database or named `*_dev` / `*_test`. The check runs before `env.ts` is loaded or a pool is opened. Rows have fixed ids and existing rows are skipped, so a second run changes nothing.
  - **Bootstrap.** Staff have no sign-up (D-012), so `db:bootstrap-admin` creates the account, encrypted MFA secret and audit row in one transaction. It refuses a second active super admin without `--additional`. The MFA secret is printed once and never logged; on the server the command runs through `docker compose exec`, because container output is shipped to Grafana.
  - **Image.** The runtime image has production dependencies only. The Prisma CLI is needed only for migrations, so it lives in the `migrate` target. This changes D-015's "same image" for the `migrate` role only. `dotenv` moved from dev to production dependencies because `env.ts` imports it. Migrations never run at container start.

### Login, sessions and "who am I" (2026-12-22)
- **D-024 — Identity work runs in `db.asIdentity`; `GET /me` finds memberships through one narrow RLS policy; no session cache yet; unverified emails may sign in; login protection follows docs/04 §2.3 in a fixed order, with Postgres as the lock of record.** *Proposed (backend developer, step 1.1).*
  - **`db.asIdentity(fn, { userId? })`.** `users` and `sessions` have no RLS, but AGENTS.md says no Prisma call outside a `db.*` helper. This one uses `c72_app` with `app.tenant_id` empty, so every tenant table returns nothing; `audit_logs` accepts `tenant_id NULL` rows for `auth.*` events.
  - **Memberships.** `/me` needs the user's tenant ids before it can call `withTenant`, but `tenant_users` shows nothing without a tenant. Migration `20261222120000_identity_membership_lookup` adds `app_user_id()` (NULL when empty, like `app_tenant_id()`) and `tenant_users_self_select`: `FOR SELECT TO c72_app USING (app_tenant_id() IS NULL AND user_id = app_user_id())`. So only inside `asIdentity`, and only the user's own rows. The business, role and permissions are then read per tenant through `withTenant`, so RLS guards every business's data. Rejected: a `SECURITY DEFINER` function, which only bypasses `FORCE ROW LEVEL SECURITY` when the migration role is a superuser.
  - **No in-process session cache** (docs/04 §2.6 allows one ≤ 30 s). Every request reads Postgres until we measure a need; a cache also needs `NOTIFY` invalidation to keep revocation instant.
  - **Unverified email.** Sign-in is allowed and `/me` reports `emailVerified: false`; step 1.3 adds verification and decides whether some actions need it.
  - **Lock order.** Per-IP attempts → account+IP failures (both Redis, 429 `RATE_LIMITED`) → user lookup → password (dummy hash for unknown emails) → failure: counters, maybe lock, audit, generic 401 → right password but locked: 429 `ACCOUNT_LOCKED` (only now, so the lock never reveals an email) → success. The 1 h account lock lives in `users.locked_until`, so a Redis restart can't lift it. `failed_login_count` decides the lock only when Redis is unreachable, and resets on success and on each lock, so old typos can't add up during an outage. Login limits run whatever `RATE_LIMIT_ENABLED` says. This replaces D-010's "5 failures → 15-minute lock" wording: the numbers are docs/04 §2.3's.
  - **MFA-pending sessions** pass only routes marked `access.sessionOrMfaPending()` (logout now, `/auth/mfa` in step 1.5); elsewhere 401 `MFA_REQUIRED`. A new login on a browser with a live cookie revokes that session first.
  - **Email hashing.** `hashEmail` (audit `emailHash`, Redis login keys) is an HMAC keyed with the existing `IP_HASH_SALT`, with an `email:` prefix so an email hash can never equal an IP hash. Kept on purpose (backend developer): one fewer secret to provision and rotate; both values are lookup keys of the same sensitivity, never credentials.
  - **Route markers.** `access.public()` / `access.session()` / `access.sessionOrMfaPending()` go into `createRoute`, appear in OpenAPI as `x-c72-access` and carry their middleware; the route-audit test reads the document and `app.routes`. Step 1.2 adds `access.permission(key)`.

### Ponytail plugin for Claude Code (2026-12-22)
- **D-025 — The Ponytail plugin is on for everyone who opens this repo in Claude Code, pinned to v5.4.0 in `.claude/settings.json`.** It tells the agent to write the smallest complete change and to reuse what the repo already has. Where it disagrees with `AGENTS.md`, `AGENTS.md` wins. It is third-party code that runs hooks on the developer's machine, so it is pinned to a tag: read the hook changes before raising the version. It needs Node on the PATH. Antigravity does not read this file, so the frontend workflow is unchanged. *Proposed (backend developer).*

### Business access checks and settings (2026-12-22)
- **D-026 — Business routes prove membership on every request and answer 404 for anything outside the caller's business; read-only businesses refuse writes; settings merge key by key; system lost reasons can't be turned off; the isolation suite is generated from the OpenAPI document.** *Proposed (backend developer, step 1.2).*
  - **Markers.** `access.member()` (any active member) and `access.permission(key)` (member whose role has `key`) are the only markers allowed under `/api/v1/t/{tenantId}`, and they are allowed nowhere else; the route-audit test checks both ways, and also calls every non-public route without a cookie and expects 401.
  - **404 vs 403.** The tenant id comes from the path only. Not a UUID, no membership, membership not `active`, business missing or `closed` → the same 404 `NOT_FOUND` body, so nobody can probe which businesses exist. A record of another business also reads as missing (RLS) → 404. 403 only once the caller is a member: `FORBIDDEN` (role lacks the permission), `TENANT_SUSPENDED`, `TENANT_READ_ONLY`. A suspended business still gives 404 to outsiders. `requireTenant` reads Postgres every time (no cache, like D-024), so a deactivation or suspension works on the next request.
  - **Read-only.** GET/HEAD/OPTIONS pass; every other method gets 403 `TENANT_READ_ONLY` before validation, so nothing is written. `trial`, `active` and `past_due` behave alike for now; billing (docs/13) may narrow `past_due` later.
  - **Settings.** `tenants.settings` keys are camelCase in the database too (docs/03 listed snake_case), so nothing maps between storage and API. The schema lives in `shared/src/settings.ts`. PATCH merges the sent keys into what is stored and never replaces the object; unknown keys are rejected; GET fills defaults for unset keys and hides stray stored keys. `mfaRequired` and `allowManagerExport` are stored now and enforced in later steps (1.5, export).
  - **Timezone and country.** Named IANA zones only (`Area/City`, not `Etc/…`) that `Intl.DateTimeFormat` accepts, or exactly `UTC`; offsets such as `+05:30`, `GMT+5`, `Etc/GMT-5` are refused because they ignore daylight saving. Stored under the current name: browsers in India often send `Asia/Calcutta`, and ICU itself resolves `Asia/Kolkata` to the old name, so a small alias map (`Asia/Calcutta`, `Asia/Katmandu`, `Asia/Saigon`, `Asia/Rangoon`, `Europe/Kiev`) is applied after resolving. Country: two capital letters that `Intl.DisplayNames` (`fallback: "none"`) knows, minus CLDR's non-countries (`ZZ`, `EU`, `EZ`, `UN`, `QO`). No new dependency for either.
  - **System lost reasons.** Rows with `is_system_key` (`duplicate`, `invalid_enquiry`) can be renamed and reordered but not deactivated (422 with a field message): the conversion-rate formula (docs/01 §6) needs them. No lost reason or lead source is ever deleted.
  - **Auto-assign targets.** `autoAssignUserId` is a membership id (`tenant_users.id`), like `leads.assigned_user_id`. The service checks the target through `withTenant` (another business's team or member reads as missing → 422); migration `20261222140000_lead_source_auto_assign_fks` adds the composite FKs `(tenant_id, auto_assign_team_id) → teams` and `(tenant_id, auto_assign_user_id) → tenant_users` (ON DELETE RESTRICT) as the backstop. **For step 1.4:** deactivating a member must clear or reassign any lead source whose `autoAssignUserId` points at them (the service only checks "active" when the source is saved). Nothing is deleted, so RESTRICT never gets in the way.
  - **Isolation suite** (`tests/tenant-isolation.test.ts`). Reads every `/api/v1/t/{tenantId}` route from the OpenAPI document. A fixture table maps each record param (`"<segment>/{param}"`, e.g. `lost-reasons/{id}`) to a query that finds a real id in a given business; a param with no fixture fails the suite. As Second Business's owner: Demo's tenant id → 404, and Second's tenant id with Demo's record ids → 404, with no Demo id or name in the body. Permission matrix: for every route, each system role from `SYSTEM_ROLE_PERMISSIONS` either gets 403 (lacks the key) or gets past the checks.
  - **`zod` in `shared/package.json`** is a declaration, not a new install: the same `zod` 4 is already a root dependency. zod 4 adds methods per schema instance, so a schema built in `shared` before `@hono/zod-openapi` loads has no `.openapi()`; the backend wraps the shared shapes with its own `z` for OpenAPI names.

### Sign-up, email and password reset (2026-12-23)
- **D-027 — Email goes out from the worker through Mailpit's or Resend's HTTP API (no mail library); sign-up creates the business in one transaction with the seed's business creator and does not sign in; replies that could reveal an account are identical and take at least 600 ms; the common-password list comes from SecLists; tests set their own environment.** *Proposed (backend developer, step 1.3).*
  - **Providers.** `EMAIL_PROVIDER` is `mailpit` (local, `POST {MAILPIT_URL}/api/v1/send`) or `resend` (production, `https://api.resend.com/emails`). Both are one `fetch` call (fixed host, 10 s timeout, `res.ok` checked; Resend gets an `Idempotency-Key`), so neither needs nodemailer or SMTP. `SMTP_HOST`/`SMTP_PORT` are replaced by `MAILPIT_URL`. `env.ts` refuses `NODE_ENV=production` unless the provider is `resend` with `EMAIL_API_KEY`, so production can't silently send into a void.
  - **Queue.** Requests only queue (`auth-email`, after commit, `queueWithin`); the worker sends. The raw link token rides in the job encrypted with `encryptSecret`, because Postgres holds only its hash; no email address goes into Redis. New `sent_at` columns on `email_verifications` and `password_resets` make a re-run send nothing. Kinds and ids: docs/06 §2.1. No reconciler: a lost job is recovered by asking again.
  - **Register.** One `withTenant({ tenantId: newId })` transaction: user (unverified), then `createBusinessWithDefaults` (`modules/tenant/create-business.ts`, also used by `db:seed`, so the two can't drift: tenant `trial`, memberships, default sources and reasons, `lead_number` counter), the 24 h verification token and audit rows. `settings` stays `{}` because GET fills the defaults (D-026), and `slug` stays NULL. Timezone goes through `normaliseTimeZone` and country through `isCountryCode`, falling back to `Asia/Kolkata` / `IN` rather than refusing a browser guess. A known email creates nothing and queues "someone tried to sign up with your email", which links to the forgot-password page instead of carrying a reset token, so a stranger can't rotate someone's reset links. Two sign-ups racing on one email: the unique violation is treated as the known-email case.
  - **No sign-in after register or reset.** Register keeps D-024: the person signs in afterwards, and an unverified email may sign in; nothing needs a verified email yet. Reset never signs in either.
  - **Same reply, same time.** Register, resend-verification and forgot-password always answer 202 with one body and wait until 600 ms + 0–100 ms jitter after they started, whatever happened (owner's request): known and unknown emails do very different amounts of work. Measured locally: both land between 0.6 and 0.7 s. If production's new-account path ever takes longer than the floor, raise `RESPONSE_FLOOR_MS`.
  - **Non-active users** get nothing: a reset or verify link of a user who is not `active` gives the bad-link 422, forgot/resend issue no token, the login lock issues no reset token, and the worker re-checks the status before sending (owner's request).
  - **Common passwords.** SecLists `Passwords/Common-Credentials/xato-net-10-million-passwords-100000.txt` (MIT, Copyright (c) 2018 Daniel Miessler; Mark Burnett's 10 million passwords, xato.net). Only entries of 10–128 characters are committed (2,311 lines, 27 KB): shorter ones already fail the length rule, so the result is the same as the full list. Lowercased; compared case-insensitively.
  - **Tests.** `backend/bunfig.toml` preloads `tests/setup.ts` (`NODE_ENV=test`, `backend/.env.test` loaded with override); `prepare-test-db.ts` does the same, so `bun run --cwd backend test` works in Windows cmd. The 30 s timeout is `bun test --timeout 30000` in the script: Bun applies a preloaded `setDefaultTimeout` to the first test file only, and `bunfig.toml` has no timeout key. The per-file 20 s / 30 s hook timeouts are gone.

### Earlier ideas that were replaced (kept for the record)
- pg-boss queue → D-003. NestJS → D-002. Next.js with rewrites → D-011 + Caddy (D-008). RFC 9457 errors → D-007. Session-held active tenant → D-005. Separate ADR files → this log.

## Open questions (need Click 72's answer)
| ID | Question | Our default if no answer | Needed by |
|---|---|---|---|
| Q-01 | Hosting: single VPS with Docker Compose + Caddy (cheapest, our proven setup) or AWS from day one? Region (India/Mumbai vs other)? | One VPS in India or Singapore; documented move-to-AWS path | Phase 0 |
| Q-02 | Approve the stack in D-001/D-002/D-011 (Blueprint asks for approval of alternatives) | Bun + Hono + Prisma + Postgres + Redis/BullMQ + Vite React | Phase 0 |
| Q-03 | Custom lead fields: BP M4 lists them as optional V1 fields, BP §23 lists them as V2 | V1 stores `custom` JSON from integrations and shows it read-only; no field builder until V2 | Phase 2 |
| Q-04 | CSV **import** of existing leads (not in BP §2.1, but most new customers need it) | Simple owner-only import ≤ 5,000 rows: upload → row-by-row preview with errors and duplicates → save or discard; if time allows in Phase 8, else V1.1 | Phase 5 |
| Q-05 | Start Meta Business Verification now? Direct Meta in V1 or V1.1? | Bridge in V1, direct in V1.1; verification started in Phase 0 | Phase 0 |
| Q-06 | Plans, prices, limits, trial length, grace policy | 14-day trial, 7-day grace, 30-day read-only, then suspend (docs/13) | Phase 9 |
| Q-07 | Email provider | Resend | Phase 1 |
| Q-08 | Do managers see unassigned leads? | Yes, so they can assign them | Phase 2 |
| Q-09 | Retention periods | docs/03 §5 | Phase 8 |
| Q-10 | Legal review (DPDP Act/Rules, ToS, DPA, privacy policy) | Engage counsel during Phase 7 | Phase 9 |
| Q-11 | GST invoicing approach | Ask the accountant: Razorpay invoices vs our own numbering | Phase 9 |
| Q-12 | Lead number format | `C72-LEAD-000001` per business | Phase 2 |
| Q-13 | MFA mandatory for owners? | Optional, each business can enforce it; mandatory for Click 72 staff | Phase 1 |
| Q-14 | Conversion-rate denominator (BP M3 asks for it to be documented) | Leads created in range, excluding Lost-Duplicate and Lost-Invalid (docs/01 §6) | Phase 5 |
| Q-15 | Repeat enquiry on a Won/Lost lead: reopen automatically? | No — add a note; each business can switch auto-reopen on | Phase 3 |
| Q-16 | Who approves Click 72 support access to a business? | The business owner; emergency self-approval notifies the owner at once | Phase 7 |
| Q-17 | Error tracking: Sentry, or Grafana logs only? | Sentry free tier for frontend + backend exceptions, Grafana for logs/metrics | Phase 0 |
| Q-19 | Distributed tracing (OpenTelemetry) on the webhook → worker → lead flow? | Decide in Phase 6; request ids in logs may be enough | Phase 6 |
| Q-20 | Make the customer app installable on phones (web app manifest + icons, no offline sync)? | Product call for Click 72; cheap to add in Phase 8 | Phase 8 |
| Q-18 | Point-in-time recovery: nightly backups meet BP's RPO 24 h; add continuous WAL archiving (RPO minutes)? | Nightly encrypted dumps at launch; add WAL-G before commercial launch | Phase 8 |

## Blueprint deviations
| BP ref | Blueprint says | We do | Why | Approved? |
|---|---|---|---|---|
| §5.1, §6.1 | Next.js; Node.js + NestJS/Express | Vite + React; Bun + Hono | D-001, D-002, D-011 | Q-02 |
| §10 | "Overdue" as a follow-up status | Derived `isOverdue` | D-013 | Q-02 |
| §7.1 | 15 tables | Adds teams, team_members, invitations, lead_enquiries, lost_reasons, tenant_counters, reminders, idempotency_keys, exports, support_grants, platform_admins, plans, payments | Needed to meet the Blueprint's own functional rules | Q-02 |
| §12 | Hosting: AWS or another approved provider | VPS with Docker Compose first | Cost (BP §22 ₹2,100–5,000/month) and team experience | Q-01 |

## Session notes
### 2026-12-23 (step 1.3)
- Sign-up with a new business, verify email, resend, forgot/reset password, the account-lock email, the `auth-email` worker, the common-password list (D-027). `API_VERSION` 0.4.0. Migration `20261223090000_auth_email_sent_at`. Handoff for the frontend: `docs/handoff/1.3-signup-email.md`.
- Local `.env` files need `EMAIL_PROVIDER=mailpit` and `MAILPIT_URL` (the old `smtp` value now fails start-up).
- Tests read queued jobs straight from the `auth-email` queue in the test Redis (no worker runs) and call the worker handler with a recording sender.

### 2026-12-22 (step 1.2)
- `requireTenant`, `requirePermission`, `access.member()` / `access.permission(key)`, the tenant-isolation suite and permission matrix, business profile and settings, lost reasons, lead sources (D-026). `API_VERSION` 0.3.0. Handoff for the frontend: `docs/handoff/1.2-business-settings.md`.
- `idempotency_keys` has no FK to `tenants`, so the test reset now truncates it too; otherwise a key from an earlier run replays.
- Seeding plus one login can take over 5 s on a slow machine, so the new suites give their `beforeEach` 20 s.

### 2026-12-22 (step 1.1)
- Login, logout, `GET /me`, route markers and the route-audit test (D-024). `API_VERSION` 0.2.0. Handoff for the frontend: `docs/handoff/1.1-auth.md`.
- Redis counters (`lib/fixed-window.ts`, shared with the rate limiter) give up after 1 s: the client retries forever while Redis is down (needed by BullMQ), which would otherwise hang a login instead of failing open.
- Tests call `app.request(path, init, { requestIP })` to play different client IPs, and `tests/helpers/capture-logs.ts` points the pino stream at an array to prove nothing secret is logged.

### 2026-12-22
- Step 0.4 (D-023): system roles migration, `shared/src/defaults.ts`, `db:seed`, `db:bootstrap-admin`, `backend/Dockerfile`, Docker build in CI. Password hashing moved from `lib/hash.ts` to `lib/password.ts`, next to the password rules.
- Test suites share one process and one set of database pools, so none of them may call `closeDb()`; `tests/helpers/test-db.ts` resets the tables and keeps the system roles.

### 2026-12-16
- Shared rules setup (D-022): `CLAUDE.md` → `AGENTS.md`, `.agents/rules/frontend-workflow.md`, `STEPS.md`, `docs/prompts/`, CODEOWNERS set to the owner.
- Team roles: the owner builds and reviews the backend (with Claude); the frontend developer builds the frontend (Antigravity with Gemini) from prompts written against the finished backend API.
- CSRF guard and closed CORS (D-021).
- Phase 0 hardening (D-020): no role passwords in migrations, real client IP for rate limits, `prisma.config.ts` loads `backend/.env`, HSTS in production, 1 MB body limit enforced, top-level email/phone redacted in logs.

### 2026-12-02
- Read the Blueprint end to end; wrote the first plan and docs.
- Moved the plan onto the team's usual way of working: plan + history files, feature modules, error envelope, env parser, sessions, queue-after-commit, real-DB tests, OpenAPI → frontend types, VPS + Caddy deploy.
- Added the no-caching rule (backendPlan §3.3 rule 13, D-019). Logged CSV import, tracing and an installable app as open questions (Q-04, Q-19, Q-20) instead of adding them to scope.
