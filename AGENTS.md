# AGENTS.md — Click 72 CRM

Rules for every developer and AI agent in this repo. Claude Code reads this file through `CLAUDE.md`; Antigravity (Gemini) reads it directly from the repo root (D-022).

**Read first, every task:** [`backendPlan.md`](backendPlan.md) (the plan) and [`history.md`](history.md) (rules R-x, decisions D-xxx, open questions Q-xx). Then the `docs/` file for the area you touch. Where the plan and `history.md` disagree, `history.md` wins. If code and docs disagree, flag it and fix one of them in the same PR.

## Team workflow (read before every task)
| Who | Builds | With |
|---|---|---|
| Backend developer (GitHub `sufipvt`) | Backend and frontend steps, and reviews **every** pull request | Claude Code in VS Code |
| Frontend developer | Backend and frontend steps | Antigravity (Gemini) |

Either developer can take any step (D-031). What a step may touch comes from its row in `STEPS.md`, not from who builds it: backend steps touch `backend/`, `shared/`, `docs/`, root config and `.github/`; frontend steps touch `frontend/` and `admin/` only.

1. **Read [`STEPS.md`](STEPS.md) first.** Work only on a step whose status is `Ready` and that nobody else has taken. Set it to `In progress` and put your role in its Who column in your branch.
2. **One step = one branch = one pull request.** Never push to `main`; a GitHub ruleset blocks it. Merging needs green CI.
3. **Plan first.** List the files you will create or change and the tests, then stop and wait for the human's "go".
4. **Backend first, then frontend.** A frontend step starts only after its backend step is merged. The frontend uses `docs/openapi.json` and the generated `src/api/schema.d.ts`; it never hand-writes API types. Each frontend step has a prompt in [`docs/prompts/`](docs/prompts/).
5. **Stay in the step's folders.** If a frontend step needs an API change, stop and make it a backend step (its own branch and pull request); never patch `backend/` from a frontend step.
6. **Line endings are LF** (`.gitattributes`). On Windows, use cmd syntax in cmd (`set "NAME=value"`) and PowerShell syntax in PowerShell (`$env:NAME="value"`).
7. **Never commit `.env` files**, only `*.example`. Never paste a real `.env` into a chat, prompt or screenshot.
8. **Before you push:** `bun run check`, and for backend work `bun run --cwd backend test` and `bun run gen:api` (commit any diff).

## What this is
Multi-business SaaS CRM for small/medium businesses: capture leads → assign → log calls & remarks → schedule follow-ups → reliable reminders → track Won/Lost and team performance. Owned by Click 72. Requirement source: the Click 72 CRM Blueprint (BP §x).

## Working rules (from history.md)
- The plan is approved; work goes step by step from `STEPS.md`, each step on the backend developer's go-ahead (R-1, R-2, D-022).
- Route change → `bun run gen:api` and commit `docs/openapi.json` + generated types (R-3).
- Decision made or changed → add/update a D-entry in `history.md` with the *why*, same PR (R-4).
- Nothing from BP §2.2 exclusions (AI features, call recording, WhatsApp automation, bulk messaging, IVR, auto-dialling, native apps, complex pipelines) without written approval (R-6). If asked, say so and point to `history.md`.

## Stack
Bun · TypeScript strict · Hono + `@hono/zod-openapi` (Zod v4) · Prisma 7 + `@prisma/adapter-pg` · PostgreSQL 17 with RLS · Redis 7 + BullMQ · pino · Vite + React + React Router + TanStack Query + React Hook Form + Tailwind v4 + shadcn/ui · `openapi-typescript` + `openapi-fetch` · Biome · `bun test` · Playwright · Docker Compose + Caddy.

## Layout
```
backend/src/app.ts          builds the Hono app (no port) — tests and scripts import it
backend/src/index.ts        starts the API; clean shutdown
backend/src/worker.ts       BullMQ workers + repeatable jobs (separate process)
backend/src/config/env.ts   typed env; reports every problem at once, exits
backend/src/lib/            prisma, db (withTenant/asIdentity/asWorker/asPlatform), redis, logger, errors, audit,
                            hash, crypto, cookies, phone, time, queue-within, idempotency, pagination
backend/src/middleware/     request-id, security-headers, request-log, error-handler, rate-limit,
                            session, csrf, tenant, permission
backend/src/modules/<feature>/  <feature>.routes.ts · .platform.routes.ts · .service.ts · .policy.ts
                            · .schemas.ts · .repo.ts (complex queries only) · .queue.ts · .worker.ts
backend/prisma/schema/      one .prisma file per domain; migrations in backend/prisma/migrations
backend/tests/              bun test against real Postgres + Redis
frontend/                   Vite + React — app.click72.com
admin/                      Vite + React — admin.click72.com (Click 72 staff)
shared/                     enums, permission table, limits, error codes, phone/date helpers (no framework code)
deploy/                     docker-compose.prod.yml, Caddyfile, scripts/, alloy/, docs/ (runbooks) — not created yet
.agents/rules/              extra rules Antigravity loads (frontend workflow)
docs/prompts/               one prompt per step (see docs/prompts/README.md)
docs/                       specs + openapi.json (generated)
```

## Docs map
| Touching… | Read |
|---|---|
| Features, roles/permission matrix, statuses, report formulas, pages | `docs/01-product-scope.md` |
| Topology, request lifecycle, frontends, environments | `docs/02-architecture.md` |
| Tables, RLS, DB roles, indexes, retention | `docs/03-data-model.md` |
| Auth, permissions, webhooks, logging, security gates | `docs/04-security.md` |
| Endpoints, error codes, conventions | `docs/05-api-contract.md` |
| Queues, reminders, webhook pipeline | `docs/06-background-jobs.md` |
| Website / Google / Meta capture | `docs/07-integrations.md` |
| Load numbers, performance targets | `docs/08-capacity-performance.md` |
| VPS, CI/CD, backups, monitoring, runbooks | `docs/09-infra-deployment-ops.md` |
| Tests, Definition of Done | `docs/10-testing-qa.md` |
| Calendar, who does what, workflow | `docs/11-roadmap-team.md` |
| Privacy (DPDP) | `docs/12-privacy-compliance.md` |
| Billing | `docs/13-billing-subscriptions.md` |
| Release gate | `docs/15-acceptance-checklist.md` |

## Non-negotiable rules

### Keeping businesses apart (most important)
- Tenant routes are `/api/v1/t/{tenantId}/…`; `requireTenant` proves an active membership on **every** request. Not a member, or a record outside the caller's scope → **404**. Member without the permission → **403**. Never read a tenant id from a body or query.
- Every tenant-owned table has `tenant_id`, RLS `ENABLE` + `FORCE`, the `tenant_isolation` policy and composite FKs `(tenant_id, x_id)`. `bun run db:lint-rls` must pass.
- Database access only inside `db.withTenant(ctx, tx => …)` (or `db.asWorker` / `db.asPlatform`). No Prisma calls outside them. `db.asIdentity` is for identity tables only: `users`, `sessions`, and the caller's own memberships before a business is chosen (D-024).
- New routes are picked up by the tenant-isolation suite automatically (it reads the OpenAPI route list). Never skip or mark them pending.

### Authorisation
- Every route spreads a marker from `middleware/access.ts` into `createRoute`: `access.public()`, `access.session()`, or for `/t/{tenantId}` routes `access.member()` / `access.permission('<key>')` (D-026), or for `/platform/` (staff) routes `access.platform()` / `access.platformOrMfaPending()` (D-030). The route-audit test fails otherwise.
- Record scope (own / team / all) lives in `<feature>.policy.ts` (`scopeWhere(ctx)` for lists, `assertCan(ctx, record)` for one). No ad-hoc `if (role === "manager")` in routes or services.
- Bulk endpoints check every id. Hiding UI is never security.

### Data integrity
- `lead_activities`, `lead_assignments`, `lead_enquiries`, `audit_logs` are append-only. Corrections are new rows.
- Lead status (`new | pending | won | lost`) and call outcome are separate. Lost needs a lost reason.
- Multi-step writes (lead + counter + activity + assignment + follow-up + reminder) = one transaction, with `audit(tx, …)` inside it.
- Timestamps are `timestamptz` UTC; shown in the business's timezone. Never use server local time for business logic.
- Phones: raw + E.164 via `normalisePhone(raw, tenant.defaultCountry)` from `shared/`. Duplicate key `(tenant_id, normalised_phone)`.
- Leads are archived, never hard-deleted by users.
- Reports: SQL over records, formulas exactly as docs/01 §6.

### API conventions
- Define routes with `createRoute` + Zod; document summary, description, tags and **every** response status (`...errorResponses(401, 403, 404, 422)`).
- Errors: throw `AppError` (`AppError.notFound()`, `.invalid(message, fields)`, `.conflict()`, …). Envelope `{ error: { code, message, fields?, requestId } }`. Codes only from `shared/errors.ts`. Messages are plain words a salesperson understands.
- JSON camelCase; lists `{ items, nextCursor }` with `limit` ≤ 100; creates accept `Idempotency-Key`; lead PATCH needs `If-Match`.
- Every API response is `Cache-Control: no-store`; never cache private data in Redis or Caddy (D-019).
- Zod objects are strict (unknown keys rejected). Map input to Prisma fields explicitly; never spread a request body into a query.

### Jobs
- Commit rows first, then `queueWithin(...)` with a deterministic `jobId` (no `:` in ids). Never enqueue inside the transaction and never let a queue failure fail the request.
- Handlers are idempotent: re-read the row, act only if still in the expected state.
- Reminders are claimed from Postgres (`FOR UPDATE SKIP LOCKED`), deduped by `dedupe_key`. The reconciler re-queues anything stuck.

### Security hygiene
- No `$queryRawUnsafe` / `$executeRawUnsafe`; raw SQL only as tagged templates. Sort/filter fields from allow-lists.
- Sessions: opaque token in `__Host-c72_sid`; only its peppered hash in Postgres. Writes need `X-C72-Client: 1`, and an `Origin` (when sent) from `APP_ORIGINS` (`middleware/csrf.ts`); webhooks under `/api/v1/hooks/` are exempt. No CORS headers, ever (D-021).
- Never log passwords, tokens, cookies, secrets, webhook payloads, full phones or emails; use the pino logger (redaction configured), never `console.log` in committed code. No request bodies logged for auth, leads, hooks.
- Secrets only via env, added to `config/env.ts` and `.env.example` together. Never commit `.env*` except examples. Migrations never contain passwords (D-020).
- Client IP only through `clientIp(c)` (`lib/client-ip.ts`); never read `X-Forwarded-For` directly (D-020).
- Webhooks: verify signature/key on the **raw body** in constant time before parsing; dedupe by external event id; respond fast; process in the worker.
- Outbound HTTP: allow-listed hosts, 10 s timeout, check `res.ok`. Never fetch a user-supplied URL.
- Frontend: no `dangerouslySetInnerHTML`, no tokens in localStorage, nothing secret in `VITE_*` variables.
- New dependency → one line in the PR on why, and what we'd do without it.

## Conventions
- Files ≤ ~400 lines; split by responsibility. Comments explain *why* and point to plan sections or D-numbers.
- DB `snake_case` (Prisma `@map`), TypeScript and JSON camelCase, UUIDv7 ids, money in integer paise.
- Schema change → Prisma schema + migration (raw SQL for RLS/grants/triggers in the same folder) + `docs/03-data-model.md`. Expand → migrate → contract.
- `API_VERSION` in `app.ts` bumps per phase with a changelog line in the OpenAPI description; `docs/handoff/` holds one note per backend step for the frontend developer (e.g. `docs/handoff/1.1-auth.md`).
- Frontend: every screen has loading, empty and error states; works at 360 px; keyboard accessible; dates in the business's timezone; mutations send `Idempotency-Key` and disable the button while pending.
- Commits: Conventional Commits. Branches: `feat|fix|chore|docs/<module>-<thing>`.

## Commands (defined in Phase 0; keep in sync)
```bash
bun install                      # root workspaces
bun run infra:up                 # docker compose: Postgres 17 (5435) + Redis 7 (6382) + Mailpit
bun run dev:backend              # API on http://localhost:4000 (docs at /openapi)
bun run dev:worker               # BullMQ workers; sends email (Mailpit UI http://localhost:8025)
bun run dev:frontend             # app on http://localhost:5173
bun run dev:admin                # admin on http://localhost:5174
bun run --cwd backend db:generate | db:migrate | db:deploy | db:role-passwords | db:lint-rls
                                 # db:migrate/db:deploy also set c72_* role passwords from the env (D-020)
bun run --cwd backend db:seed    # demo businesses, local/test DB only; needs SEED_USER_PASSWORD (D-023)
bun run --cwd backend db:bootstrap-admin --email <email> --name "<name>"   # Click 72 staff account + MFA secret
docker build -f backend/Dockerfile -t click72-backend .   # API + worker image; add --target migrate for migrations
bun run gen:api                  # docs/openapi.json + frontend/admin schema.d.ts
bun run check                    # biome + tsc in every workspace
bun run --cwd backend test       # creates/migrates *_test DB, then bun test (sets NODE_ENV=test and reads backend/.env.test itself)
bun run e2e                      # Playwright (not installed yet)
```

## Before saying a task is done
Tests pass locally; tenant-isolation suite green; `gen:api` committed if routes changed; docs and `history.md` updated; every code path you touched exercised; PR template checklist ticked.
