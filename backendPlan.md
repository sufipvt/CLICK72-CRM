# Click 72 CRM — Backend Plan

Status (2026-12-02): **Planning. No code or migrations yet. Waiting for Click 72 to approve this plan and answer the open questions in `history.md` (Q-01, Q-02, Q-05 first). Work starts on a phase only when the owner says so.** Where the build later differs from this plan, `history.md` is authoritative.
Source: *CLICK 72 CRM — Complete PRD/SRS/Developer Handover v1.0* (the "Blueprint", referenced as **BP §x**).
Companion files: [`history.md`](history.md) records every rule, decision and its reason (IDs like `D-012`, open questions `Q-01`). The detailed specs live in [`docs/`](docs) (listed in §15).

---

## 1. Scope

### In scope (Version 1, BP §2.1)
| # | Part | Backend meaning |
|---|------|-----------------|
| 1 | Accounts & businesses | Registration, email verification, login, MFA, invites, one workspace per business, roles Owner / Manager / Salesperson, teams |
| 2 | Leads | Manual entry, central lead list, lead numbers, search/filter/sort, duplicates, archive/restore, export |
| 3 | Assignment | Assign, reassign, bulk assign, auto-assign per source, full history |
| 4 | Calls & history | Click-to-call (`tel:`), call outcome, remarks, append-only activity timeline, status New/Pending/Won/Lost with lost reasons |
| 5 | Follow-ups & reminders | Schedule, reschedule, complete, cancel; reminder 1 hour before (in-app + email), overdue lists |
| 6 | Lead capture | Website/Zapier webhook, Google Ads lead-form webhook, Meta via Zapier/Pabbly in V1 (direct in V1.1) |
| 7 | Dashboards & reports | Owner/manager/salesperson dashboards, source/employee/follow-up/call reports with fixed formulas |
| 8 | Super Admin | Click 72 platform console: businesses, plans, usage, health, audited support access |
| 9 | Billing | Razorpay subscriptions, plan limits, grace policy (before commercial sales) |
| 10 | Operations | Backups + tested restore, monitoring, audit log, runbook |

### Out of scope now (BP §2.2)
AI calling/summaries/scoring, call recording, speech-to-text, WhatsApp automation, bulk promotional messaging, complex pipelines, IVR/auto-dialling, native mobile apps. Telephony, custom workflows and calendar sync are V2 (BP §23). Feature-by-feature detail: [`docs/01-product-scope.md`](docs/01-product-scope.md).

---

## 2. Stack

A stack both developers already know well, so they are productive from day one (D-001). Blueprint §5.1/§6.1 asks that alternatives to its suggested stack be approved: Q-02.

| Layer | Choice |
|---|---|
| Runtime | **Bun** (pinned, e.g. 1.3.x) for backend, scripts and tests |
| HTTP | **Hono** + **`@hono/zod-openapi`** (Zod v4 schemas drive validation **and** the OpenAPI spec) |
| Database | **PostgreSQL 17**, **Prisma 7** with `@prisma/adapter-pg`, multi-file schema `backend/prisma/schema/*.prisma`, client generated into `backend/src/generated/prisma` |
| Tenant safety net | Postgres **Row-Level Security** + `SET LOCAL app.tenant_id` per transaction (D-004) |
| Queues | **Redis 7** (`noeviction`, AOF on) + **BullMQ**, separate worker process `backend/src/worker.ts` |
| Logging | **pino** (pretty in dev, JSON in prod) with redaction; Grafana Alloy ships logs/metrics |
| Errors | Sentry (frontend + backend exceptions) — Q-17 |
| Frontend | **Vite + React + TypeScript**, React Router (SPA), TanStack Query, React Hook Form + Zod, Tailwind CSS v4 + shadcn/ui, `openapi-fetch` with types from `openapi-typescript` |
| Lint / format | **Biome** + `tsc --noEmit` |
| Tests | `bun test`, in-process `app.request()` against a real Postgres + Redis; Playwright E2E; k6 load |
| Email | Resend (or SendGrid) — Q-07 |
| Payments | Razorpay Subscriptions |
| Hosting | One VPS with Docker Compose behind **Caddy** (default), AWS later — Q-01 |

New dependencies are added in the phase that needs them, with a one-line reason in the PR.

---

## 3. Architecture

### 3.1 Process model
- **API** (`backend/src/index.ts` starts what `backend/src/app.ts` builds): Hono, stateless, validates everything with Zod, documents every route.
- **Worker** (`backend/src/worker.ts`): BullMQ consumers and repeatable jobs — reminder dispatch, notification emails, webhook processing, integration health, exports, billing events, retention, reconciler. Same codebase, separate process, same Docker image.
- **Postgres is the source of truth.** Redis holds queues, rate-limit counters and short caches. **Nothing important lives only in Redis**: every job has a database row it can be rebuilt from (D-006).
- **Frontends** are static SPAs served by Caddy: `app.click72.com` (customers) and `admin.click72.com` (Click 72 staff). Caddy proxies `/api/*` on each host to the API, so the browser stays same-origin and the session cookie is first-party (D-008). `api.click72.com` serves only webhooks and health.

### 3.2 Code layout (feature modules)
```
backend/src/
  app.ts, index.ts, worker.ts
  config/env.ts              # typed + validated env; collects every problem, fails fast
  lib/                       # prisma, db (withTenant/asWorker/asPlatform), redis, logger, errors,
                             # audit, hash, crypto (AES-256-GCM, key versions), cookies, phone, time,
                             # queue-within, idempotency, pagination
  middleware/                # request-id, security-headers, request-log, error-handler, rate-limit,
                             # session, csrf, tenant, permission, plan-limits
  modules/<feature>/
    <feature>.routes.ts            # /api/v1/t/{tenantId}/... (tenant users)
    <feature>.platform.routes.ts   # /api/v1/platform/... (Click 72 staff only)
    <feature>.service.ts           # business rules, no HTTP
    <feature>.policy.ts            # who may see/do what on which record (scope rules)
    <feature>.schemas.ts           # Zod schemas (also drive OpenAPI)
    <feature>.repo.ts              # only where queries are complex; simple CRUD stays in the service
    <feature>.queue.ts / .worker.ts
  generated/prisma/          # Prisma client (git-ignored)
backend/prisma/schema/       # one .prisma per domain: base, identity, tenant, lead, followup,
                             # integration, billing, platform, audit
backend/prisma/migrations/   # Prisma migrations + raw SQL (RLS, grants, triggers, trigram indexes)
backend/tests/               # unit + integration (real Postgres + Redis)
backend/scripts/             # export-openapi, bootstrap-platform-admin, prepare-test-db, lint-rls, seed
frontend/  admin/            # Vite + React SPAs
shared/                      # framework-free: enums, permission table, limits, error codes, phone/date helpers
deploy/                      # docker-compose.prod.yml, Caddyfile, scripts/, alloy/, cron/
docs/                        # detailed specs (§15)
```
Modules: `auth`, `me`, `tenants`, `members`, `teams`, `lead-sources`, `lost-reasons`, `leads`, `activities`, `assignments`, `duplicates`, `follow-ups`, `reminders`, `notifications`, `reports`, `exports`, `integrations`, `webhooks`, `billing`, `audit`, `platform`, `health`. A module calls another module's **service**, never its repo or Prisma models directly.

### 3.3 Cross-cutting rules
1. **Error envelope** (one shape everywhere, documented in OpenAPI): `{ "error": { "code": "VALIDATION_FAILED", "message": "Please fix 2 things below.", "fields": [{ "path": "phone", "message": "Enter a valid mobile number. This one has 9 digits." }], "requestId": "…" } }`. Services throw `AppError` (`AppError.notFound()`, `.invalid(msg, fields)`, `.conflict()` …); codes live in one `ErrorCode` union; routes document errors with `errorResponses(401, 404, 422)`. Messages are written for the end user (D-007).
2. **Tenant from the URL, proven every request.** Tenant routes are `/api/v1/t/{tenantId}/…`. `requireTenant` checks an active membership and tenant status; not a member → **404**; member without the permission → **403**. The tenant id in a body or query is never trusted (D-005).
3. **Database safety net.** Every tenant query runs inside `db.withTenant(ctx, tx => …)`, which sets `app.tenant_id` for that transaction; RLS returns zero rows for any other tenant even if a filter is forgotten (D-004). `bun run db:lint-rls` fails CI if a tenant table lacks RLS.
4. **Permissions** are string keys in `shared/permissions.ts` (matrix in docs/01 §4.2). Routes declare `requirePermission('lead.assign')`; record scope (own leads / team / all) is decided in `<feature>.policy.ts`. Hiding a button is never security.
5. **IDs:** UUIDv7 keys; lead numbers per tenant (`C72-LEAD-000123`).
6. **JSON in camelCase**; timestamps ISO-8601 UTC; the frontend shows them in the business's timezone.
7. **Pagination:** `limit` (max 100) + opaque `cursor`; response `{ items, nextCursor }`.
8. **Idempotency:** `Idempotency-Key` header on creates (lead, activity, follow-up, export); unique column + race fallback returns the original (D-009).
9. **Concurrency:** `version` on leads; PATCH sends `If-Match`; stale → 409 `VERSION_CONFLICT`.
10. **Append-only history:** activities, assignments, enquiries, audit log can't be updated or deleted (DB grants + trigger).
11. **Audit:** every important write records actor, entity, action, before/after (secrets scrubbed) **in the same transaction** as the change (docs/04 §11).
12. **Queue after commit, never block:** save rows first, then enqueue with `queueWithin()` (2 s cap, never throws); deterministic job ids make re-adding harmless; a reconciler re-enqueues anything still pending (D-006).
13. **No caching of private data:** every API response carries `Cache-Control: no-store`; no response caching in Redis or Caddy for anything behind a login. Only the static frontend files are cached (hashed filenames).
14. **Privacy:** pino redaction for name/phone/email/tokens/cookies; IPs stored as salted hashes; no request bodies logged for auth, leads or webhooks; masked phones in platform views.
15. **Rate limits:** Redis fixed-window limiter per IP/user/tenant/integration; fails open if Redis is down **except** login, which also has DB-backed lockout counters (D-010).
16. **OpenAPI discipline:** see §10.

---

## 4. Data model
PostgreSQL via Prisma, one schema file per domain. Full tables, columns, indexes, RLS policies, database roles and retention: [`docs/03-data-model.md`](docs/03-data-model.md). Summary:

| Domain file | Tables |
|---|---|
| `identity.prisma` | users, sessions, email_verifications, password_resets |
| `tenant.prisma` | tenants, roles, tenant_users, teams, team_members, invitations, tenant_counters |
| `lead.prisma` | lead_sources, lost_reasons, leads, lead_enquiries, lead_activities, lead_assignments |
| `followup.prisma` | follow_ups, reminders, notifications |
| `integration.prisma` | integrations, webhook_events |
| `billing.prisma` | plans, subscriptions, payments |
| `platform.prisma` | platform_admins, platform_sessions, support_grants, announcements, feature_flags, platform_audit_logs |
| `audit.prisma` | audit_logs, idempotency_keys, exports |

Every tenant-owned row has `tenant_id`; children reference parents with composite keys `(tenant_id, id)`. Timestamps `timestamptz` (UTC). Money in integer paise.

---

## 5. Business logic (pointers)
| Rule | Where |
|---|---|
| Status vs call outcome, lost reasons, reopen | docs/01 §5.1–5.2 |
| Activity timeline (append-only, corrections) | docs/01 §5.3 |
| Assignment, auto round-robin, deactivation handover | docs/01 §5.5 |
| Follow-ups, derived overdue | docs/01 §5.6 |
| Duplicate detection & repeat enquiries | docs/01 §5.8 |
| Report formulas (conversion denominator etc.) | docs/01 §6 |
| Reminder engine | docs/06 §3 |
| Webhook pipeline | docs/06 §4, docs/07 |
| Billing state machine | docs/13 §3 |

---

## 6. API surface
Prefix `/api/v1`. Groups: `auth/*`, `me`, `t/{tenantId}/*` (tenant), `platform/*` (Click 72 staff), `hooks/*` (webhooks), plus `/health`, `/ready`, `/openapi` (non-production). Inventory with permissions: [`docs/05-api-contract.md`](docs/05-api-contract.md).

---

## 7. Validation, security and privacy specifics
Full design and the security gates G0–G5: [`docs/04-security.md`](docs/04-security.md). Highlights:
- Passwords: Argon2id via `Bun.password`; 5 failures → 15-min lock; dummy hash for unknown emails; generic messages.
- Sessions: opaque random token in `__Host-c72_sid` (HttpOnly, Secure, SameSite=Lax); only its peppered hash stored in Postgres (`sessions`); revoked instantly on deactivation, password change, suspension (D-008).
- CSRF: writes need header `X-C72-Client: 1` and an allowed `Origin`.
- Webhooks: signature/key checked on the raw body in constant time; unique event ids; payloads encrypted, purged after 30 days.
- Third-party tokens: AES-256-GCM with key versions (`C72_DATA_KEY_V1…`).
- Phones: `libphonenumber-js`, tenant default country, stored raw + E.164.
- Privacy (DPDP): erase/export a lead, retention job, consent field on capture — docs/12.

---

## 8. Phases
Each phase ends with a demo on staging and the owner's go-ahead for the next. Calendar and who does what: [`docs/11-roadmap-team.md`](docs/11-roadmap-team.md).

### Phase 0 — Foundation
Bun workspaces, local `docker-compose.yml` (Postgres 17 + Redis 7 on non-standard ports), `config/env.ts`, `app.ts`/`index.ts`/`worker.ts` with clean shutdown, request id, logger with redaction, error envelope, rate limiter, security headers, `/health` + `/ready`, OpenAPI export + `gen:api`, CI, Prisma multi-file schema, database roles, RLS helper, `withTenant`, `lint-rls`, test harness with `*_test` guard, frontend + admin shells with design tokens.
- **Done when:** `/health` passes; the error envelope is in OpenAPI; CI is green; `gen:api` is a no-op diff; a spike test proves two tenants never see each other's rows through `withTenant` under concurrent load.

### Phase 1 — Accounts, businesses, roles
Register → verify email → business created with defaults; login/logout, lockout, MFA, password reset, sessions list; invites; members, roles, teams; `requireTenant` + `requirePermission`; audit module; business settings.
- **Done when:** an owner registers, invites a manager and a salesperson, each sees only what the permission matrix allows (tests for every cell); every write is in the audit log; a deactivated member's session stops working at once.

### Phase 2 — Leads core
Lead sources, lost reasons, tenant counters, lead create/list/detail/edit, phone normalisation, duplicate 409 + force, search/filter/sort with cursor paging, idempotent create, archive/restore.
- **Done when:** a lead can be created from phone and laptop; the same phone in five formats is caught as a duplicate; list queries meet p95 < 500 ms on 50k seeded leads; the tenant-isolation suite covers every lead route.

### Phase 3 — Calls, history, assignment
Activity timeline, Log-call (outcome + remark + next follow-up + status in one transaction), status rules, assign/reassign/bulk with history, auto-assignment, possible-duplicate queue and merge.
- **Done when:** a call logged from the phone after tapping Call appears in the timeline; nothing in history can be edited or deleted (DB-level test); reassignment keeps the old assignee's history and moves open follow-ups.

### Phase 4 — Follow-ups and reminders
Follow-ups (create, reschedule, complete, cancel, lists, calendar), reminders table + dispatcher, in-app notifications, email, deactivation handover.
- **Done when:** every case in docs/06 §3.3 has a passing test; killing the worker mid-dispatch delivers each reminder exactly once after restart; 4,000 reminders due in one minute all go out within 2 minutes.

### Phase 5 — Dashboards, reports, export
Owner/manager/salesperson dashboards, reports with the fixed formulas, recent activity, CSV export (streamed ≤ 5,000 rows, background job above), audit log view.
- **Done when:** report numbers match a fixture set exactly (IST and a daylight-saving zone); an export respects role scope, escapes formulas and writes an audit row.

### Phase 6 — Lead capture integrations
Integrations (website/Zapier, Google Ads), webhook events, processing worker, reconciler, retries, dead events + retry button, health status and alerts, test events, customer setup docs; Meta through Zapier/Pabbly.
- **Done when:** Google's "Send test data" shows as a test event on staging; the same webhook delivered 5 times at once creates one lead; a broken integration notifies the owner; manual entry still works while every integration is failing.

### Phase 7 — Click 72 Super Admin
Platform admins (MFA required), businesses list/detail with counts only, suspend/reactivate, plans, support grants with owner approval and audit, platform health (queues, reminder lag, webhook failures), announcements, feature flags.
- **Done when:** a platform admin sees no lead data without an approved, unexpired grant; every grant use appears in the business's own audit log.

### Phase 8 — Hardening and internal launch
Security pass (ZAP, ASVS L2 sheet, Semgrep), load tests, VPS setup, Caddy, deploy script, backups + **first restore drill**, monitoring and alerts, runbook, UAT with the internal workflows named in BP §24.
- **Done when:** gate G3 in docs/04 §10 is signed off and internal users are working in production.

### Phase 9 — Billing and commercial readiness
Razorpay subscriptions, plan limits, trial/grace/read-only/suspended states, invoices, legal pages, external penetration test and fixes.
- **Done when:** gate G4 is signed off and the acceptance checklist (docs/15) has evidence for every line.

### Phase 10 (V1.1) — Direct Meta integration
After Meta Business Verification and App Review: OAuth connect, page subscription, Graph fetch, token health.
- **Done when:** a lead from a real test Page arrives without Zapier, and an expired token is detected and reconnected without losing events.

---

## 9. Configuration (env)
Validated in `backend/src/config/env.ts` (all problems reported together; the process exits). Template: [`.env.example`](.env.example) and `backend/.env.example`. Groups: app URLs and ports, `DATABASE_URL` (app role), `DATABASE_URL_WORKER`, `DATABASE_URL_MIGRATOR` (deploy only), `REDIS_URL`, session pepper, data keys, IP hash salt, email, object storage, Razorpay, Meta, Sentry, rate-limit switches.

---

## 10. OpenAPI and frontend contract rules
1. **Every route** is defined with `createRoute` and declares `summary`, `description`, `tags`, Zod schemas for params/query/body and **every** response status including the error envelope. Fields carry `.describe()`; examples where useful.
2. Tenant routes say which permission they need; platform routes are grouped under `Platform · <area>` tags.
3. After any route change: `bun run gen:api` (writes `docs/openapi.json` and `frontend/src/api/schema.d.ts` + `admin/src/api/schema.d.ts`). Commit the regenerated files with the code.
4. CI fails if `docs/openapi.json` or the generated types are stale.
5. `API_VERSION` in `app.ts` bumps per phase (`0.1.0`, `0.2.0`, …); the OpenAPI description carries a short changelog of what changed for the frontend. A frontend handoff note (`docs/handoff/<date>.md`) accompanies each batch of API PRs.
6. Breaking changes after launch need `/api/v2`.

---

## 11. Testing and quality
- **Unit:** phone normalisation, permission matrix, policies, report formulas, status transitions, reminder timing/DST, webhook signature checks, duplicate rules.
- **Integration:** `app.request()` in-process against real Postgres + Redis (Docker locally, service containers in CI); the test database must end in `_test` or the run refuses to start.
- **Tenant isolation & permissions:** generated from the OpenAPI route list, so new routes are covered automatically; blocks merge.
- **Workers:** BullMQ handlers with a fake clock; restart/duplicate scenarios.
- **Contract:** OpenAPI export deterministic and diffed in CI.
- **E2E:** Playwright on the main flows (mobile viewport for salespeople). **Load:** k6 per docs/08.
- CI: Biome, `tsc --noEmit`, tests, `db:lint-rls`, OpenAPI diff, Docker image build, compose config validation, shellcheck on deploy scripts, dependency and secret scans.
Detail and checklists: [`docs/10-testing-qa.md`](docs/10-testing-qa.md).

---

## 12. Inputs needed from the owner (not blockers for planning)
- Answers to the open questions in `history.md` (hosting, stack approval, plans/prices, email provider, retention, legal review, GST).
- Company accounts created by Click 72 (GitHub org, domain/DNS, VPS or AWS, Razorpay, email, Meta Business, monitoring) — docs/09 §1.
- **Start Meta Business Verification now** (weeks of lead time).
- Sample real-world workflows from the internal users named in BP §24 (no real personal data) for UAT scripts.
- Signed IP / source-code ownership and confidentiality terms (BP §20).

---

## 13. Risks and how the plan handles them
| Risk | Handling |
|---|---|
| One business sees another's data | URL tenant + membership check + RLS + composite FKs + generated isolation suite |
| Reminders missed or doubled | DB rows are the truth, `SKIP LOCKED` claims, dedupe keys, reconciler, restart tests |
| Redis lost | Nothing lives only in Redis; reconciler rebuilds queues from Postgres |
| Single VPS fails | Nightly encrypted offsite backups, scripted server setup + restore (RTO ≤ 8 h); move-to-AWS doc |
| Meta approval delay | Zapier/Pabbly bridge in V1 |
| Scope creep | BP §2.2 exclusions; changes only through `history.md` with owner approval |
| Two-person team | Every PR reviewed by the other dev; docs updated in the same PR |
| Bun ecosystem gaps | Check each library on Bun before adopting it (Prisma 7 adapter-pg, BullMQ/ioredis are known to work); a library that fails on Bun gets a recorded decision; Hono also runs on Node |

---

## 14. Defaults I chose without asking (owner may overturn; all logged in `history.md`)
Hono over Elysia (D-002) · Redis + BullMQ (D-003) · RLS safety net (D-004) · tenant in URL (D-005) · Vite SPA instead of Next.js (D-011) · single VPS first (Q-01 default) · overdue derived, not stored (D-013) · conversion-rate denominator (Q-14) · 14-day trial / 7-day grace (Q-06).

---

## 15. Detailed specs
| File | Contents |
|---|---|
| [docs/01-product-scope.md](docs/01-product-scope.md) | Features, roles & permission matrix, statuses, formulas, pages |
| [docs/02-architecture.md](docs/02-architecture.md) | Topology, request flow, frontends, environments |
| [docs/03-data-model.md](docs/03-data-model.md) | Tables, RLS, roles, indexes, retention |
| [docs/04-security.md](docs/04-security.md) | Threat model, controls, gates G0–G5 |
| [docs/05-api-contract.md](docs/05-api-contract.md) | Conventions, error codes, endpoints |
| [docs/06-background-jobs.md](docs/06-background-jobs.md) | Queues, reminder engine, webhook pipeline |
| [docs/07-integrations.md](docs/07-integrations.md) | Website, Google Ads, Meta, Zapier |
| [docs/08-capacity-performance.md](docs/08-capacity-performance.md) | Load numbers, targets, load tests |
| [docs/09-infra-deployment-ops.md](docs/09-infra-deployment-ops.md) | Accounts, VPS, CI/CD, backups, monitoring |
| [docs/10-testing-qa.md](docs/10-testing-qa.md) | Test strategy, checklists, Definition of Done |
| [docs/11-roadmap-team.md](docs/11-roadmap-team.md) | Two-developer calendar and workflow |
| [docs/12-privacy-compliance.md](docs/12-privacy-compliance.md) | DPDP Act |
| [docs/13-billing-subscriptions.md](docs/13-billing-subscriptions.md) | Plans, Razorpay, grace policy |
| [docs/15-acceptance-checklist.md](docs/15-acceptance-checklist.md) | Release gate (BP §21) |
