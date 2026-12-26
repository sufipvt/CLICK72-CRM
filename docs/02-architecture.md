# 02 — Architecture

Stack and code layout are in [`backendPlan.md`](../backendPlan.md) §2–§3; reasons in [`history.md`](../history.md). This file covers how the pieces fit at runtime.

## 1. Principles
1. **Modular monolith** (BP §6.1, D-015): one backend codebase, strict module boundaries, two processes (API, worker).
2. **The database is the last line of defence** (D-004): tenant isolation, append-only history and uniqueness live in Postgres constraints and RLS, not only in code.
3. **Postgres is the source of truth; Redis is disposable** (D-006): every queued job can be rebuilt from a row.
4. **Works without integrations** (BP §25): manual entry, follow-ups and reminders never depend on Meta/Google.
5. **Contract first:** routes are defined with Zod + OpenAPI; the frontend's types are generated from the committed spec.

## 2. Repository layout
```
click72-crm/
├─ backend/            Bun + Hono API (src/index.ts) and worker (src/worker.ts); Prisma; tests
├─ frontend/           Vite + React SPA → app.click72.com (customers)
├─ admin/              Vite + React SPA → admin.click72.com (Click 72 staff)
├─ shared/             enums, permission table, limits, error codes, phone/date helpers (no framework code)
├─ deploy/             docker-compose.prod.yml, Caddyfile, scripts (server-setup, deploy, backup, restore), alloy/, cron/
├─ docs/               detailed specs + openapi.json (generated, committed)
├─ docker-compose.yml  local Postgres 17 + Redis 7 (non-standard host ports 5435 / 6382)
├─ package.json        Bun workspaces + root scripts (infra:up, dev:*, gen:api)
├─ backendPlan.md      the plan
└─ history.md          rules, decisions, open questions
```
Module layout inside `backend/src/modules/<feature>/`: `.routes.ts`, `.platform.routes.ts`, `.service.ts`, `.policy.ts`, `.schemas.ts`, `.repo.ts` (complex queries only), `.queue.ts`, `.worker.ts` (backendPlan §3.2).

## 3. Runtime topology (production, one VPS — Q-01 default)

```mermaid
flowchart LR
  subgraph Internet
    U[Owner / Manager / Salesperson]
    SA[Click 72 staff]
    EXT[Website forms · Google Ads · Zapier/Pabbly · Meta · Razorpay]
  end
  subgraph VPS[VPS — Docker Compose]
    CADDY[Caddy<br/>HTTPS, static files, reverse proxy]
    API[api<br/>Bun + Hono]
    WRK[worker<br/>BullMQ]
    PG[(Postgres 17<br/>RLS on)]
    RD[(Redis 7<br/>AOF, noeviction)]
    ALLOY[Grafana Alloy]
  end
  U -->|app.click72.com| CADDY
  SA -->|admin.click72.com| CADDY
  EXT -->|api.click72.com/api/v1/hooks/*| CADDY
  CADDY -->|/api/*| API
  API --> PG
  API --> RD
  WRK --> PG
  WRK --> RD
  WRK --> MAIL[Email provider]
  WRK --> META[Meta Graph API]
  API & WRK --> R2[(Private object storage<br/>R2/S3)]
  ALLOY --> GRAF[Grafana Cloud<br/>logs, metrics, alerts]
  BK[nightly backup.sh] -->|age-encrypted pg_dump| OFF[(Offsite bucket)]
```

| Host | Caddy serves | Proxies |
|---|---|---|
| `app.click72.com` | `frontend/dist` (SPA fallback to `index.html`) | `/api/*` → `api:4000` |
| `admin.click72.com` | `admin/dist` | `/api/*` → `api:4000` (platform routes only) |
| `api.click72.com` | — | `/api/v1/hooks/*`, `/health` → `api:4000`; everything else 404 |

Only Caddy has public ports (80/443). Postgres and Redis have no host ports in production. One backend image runs three roles: `api` (default command), `worker` (`bun run src/worker.ts`), `migrate` (`bunx prisma migrate deploy`, run once per deploy before the api restarts).

## 4. Request lifecycle (tenant route)

```
Caddy (TLS, body size cap, security headers for static files)
 → request-id          (X-Request-Id in/out; on every log line)
 → security-headers    (API responses: nosniff, no-store, frame deny)
 → request-log         (method, route template, status, ms, tenantId, userId — no bodies)
 → error-handler       (AppError → envelope; unknown → 500 INTERNAL_ERROR, logged, no stack to client)
 → rate-limit          (default per IP; stricter per route)
 → session             (cookie → peppered hash → sessions row valid? user active?)       401
 → csrf                (non-GET: X-C72-Client: 1 and Origin in allow-list)                  403
 → requireTenant       (:tenantId → active membership + tenant status)                      404 / 403 TENANT_SUSPENDED
 → requirePermission   ('lead.assign' ∈ role permissions)                                   403
 → zod validation      (params, query, body; unknown keys rejected)                         422
 → handler → service
      → policy.scopeWhere(ctx) / policy.assertCan(ctx, record)                              404 out of scope
      → db.withTenant(ctx, tx => …)   BEGIN; SET LOCAL app.tenant_id, app.user_id; …; COMMIT
      → audit(tx, …) in the same transaction
      → after commit: queueWithin(…) for any jobs
 → response (camelCase JSON, never tenant internals or secrets)
```

Platform routes (`/api/v1/platform/*`) use `access.platform()` / `access.platformOrMfaPending()` (`requireStaff`, admin cookie and `platform_sessions` only) instead of session/tenant, behind `middleware/platform-guard.ts` (`X-Robots-Tag`, optional IP list) (D-030). Later steps add role checks. They reach tenant data only through `db.asPlatform(grant, …)` with an active support grant (D-012). Webhook routes (`/api/v1/hooks/*`) use no session: the integration's `publicKey` in the URL identifies the tenant and the signature proves the sender (docs/04 §5).

## 5. Database access
- `lib/prisma.ts` creates one Prisma client with `@prisma/adapter-pg` (pool size from env).
- `lib/db.ts` exports the only allowed entry points:
  - `withTenant(ctx, fn)` — interactive transaction, first statement `SELECT set_config('app.tenant_id', $1, true), set_config('app.user_id', $2, true)`.
  - `asWorker(fn)` — runs as the worker's database role, for cross-tenant queue tables only (reminders, webhook_events, exports); sets tenant context before touching lead data.
  - `asPlatform(grantCtx, fn)` — platform role; tenant data only with a valid grant.
- CI grep rule: Prisma model calls outside a `withTenant`/`asWorker`/`asPlatform` callback, and any `$queryRawUnsafe`/`$executeRawUnsafe`, fail the build.
- A Phase 0 spike proves `SET LOCAL` + RLS under concurrent requests on Bun with `adapter-pg` (D-004).

## 6. Background processing (summary — docs/06)
BullMQ queues on Redis, consumed by `worker.ts`: `reminders` (repeatable every minute), `notifications`, `webhooks`, `integrations` (health every 15 min, Meta fetch), `exports`, `billing`, `maintenance` (retention, session cleanup, reconciler every minute). Every job is idempotent and has a database row it can be rebuilt from.

## 7. Frontends
- **Vite + React + TypeScript**, React Router (SPA), TanStack Query for server state, React Hook Form + Zod for forms, Tailwind CSS v4 + shadcn/ui, Biome.
- API calls through `openapi-fetch` with types generated from `docs/openapi.json` (`bun run gen:api`). Base URL is relative (`/api/v1`) — same origin via Caddy. `credentials: "include"` and `X-C72-Client: 1` on every write.
- Routes include the tenant: `/t/:tenantId/leads`, `/t/:tenantId/leads/:leadId`, … A business switcher in the top bar changes the URL (D-005).
- **Mobile first** for salesperson screens (lead list, lead detail, log-call sheet, follow-ups); tables become cards under 768 px; tap targets ≥ 44 px.
- Every mutation sends an `Idempotency-Key` (one uuid per form submission) and disables its button while pending (BP §15 "internet drops").
- Dates always formatted in the business's timezone from `GET /me`.
- API responses are never cached (`Cache-Control: no-store`, D-019); only hashed static assets are.
- No `dangerouslySetInnerHTML`; no tokens in localStorage; CSP set by Caddy for the static files.
- Admin app: separate build, separate cookie (`__Host-c72_admin_sid`), `noindex`, optional IP allow-list in the API (`PLATFORM_IP_ALLOWLIST`, D-030).
- Browsers: last 2 versions of Chrome, Edge, Safari, Firefox; Android Chrome, iOS Safari; width ≥ 360 px.

## 8. Environments
| Env | Where | Data | Deploy |
|---|---|---|---|
| local | `bun run dev:*` + `docker compose up -d` | seed / synthetic only | — |
| staging | small VPS (or a separate compose project + database on the same VPS) at `staging-app.`, `staging-admin.`, `staging-api.click72.com` | synthetic only — **never real customer data** (BP §19.4) | on merge to `main` |
| production | production VPS at `app.`, `admin.`, `api.click72.com` | real | manual run of `deploy.sh` with a tagged release |

Integrations (Meta app, Google forms, Razorpay) use separate **test** credentials on staging (BP §12).
