# 09 — Infrastructure, Deployment & Operations

Default (Q-01): **one VPS running Docker Compose behind Caddy**, with a documented path to AWS. The Blueprint allows "AWS or another approved cloud provider" (BP §12); Click 72 decides.

## 1. Ownership (BP §20) — set up in Phase 0
Everything is created **under Click 72's company accounts**; developers are invited with least privilege.

| Account | Owner | Developer access |
|---|---|---|
| GitHub organisation (`click72-crm`, private) | Click 72 | both devs: write; branch protection applies to admins |
| Domain / DNS (Cloudflare or registrar) | Click 72 | one dev: DNS edit |
| VPS provider (or AWS) | Click 72 | SSH as `deploy` user with personal keys; root login disabled |
| Offsite backup bucket (R2/S3/B2) | Click 72 | write-only key on the server; restore key held by the Click 72 owner |
| Object storage for logos/exports | Click 72 | keys per environment |
| Email provider | Click 72 | API keys per environment |
| Grafana Cloud, Sentry, uptime monitor | Click 72 | members |
| Meta Business + developer app | Click 72 | developer role |
| Razorpay | Click 72 | test mode only; live keys only in production `.env` |
| Password manager vault | Click 72 | per-environment folders |

Written agreements before coding (BP §20): IP and source-code ownership, confidentiality, access and exit process, licences, reuse restrictions, handover. Offboarding checklist in `deploy/docs/offboarding.md`: remove from every account above, remove SSH keys, rotate every secret they could read.

## 2. Servers and domains

| | Local | Staging | Production |
|---|---|---|---|
| Hosts | `localhost:4000` (API), `:5173` (frontend), `:5174` (admin) | `staging-app.`, `staging-admin.`, `staging-api.click72.com` | `app.`, `admin.`, `api.click72.com` |
| Server | Docker Desktop: `docker-compose.yml` (Postgres 5435, Redis 6382) | small VPS, or a second compose project on the production VPS with its own database and Redis | VPS, 2–4 vCPU / 8 GB RAM / 80+ GB SSD (sizing in docs/08) |
| Data | seeds | synthetic only | real |
| Email | Mailpit container | provider sandbox / allow-listed recipients | live |
| Payments / Meta / Google | — | test credentials | live |

DNS: A records for `app`, `admin`, `api` (and staging names) → the server. Caddy gets and renews Let's Encrypt certificates itself. Email sending subdomain (`mail.click72.com`) with SPF, DKIM, DMARC.

### 2.1 Production stack (`deploy/docker-compose.prod.yml`)
| Service | Image | Notes |
|---|---|---|
| `caddy` | caddy:2 | only service with public ports (80/443); serves `frontend/dist` and `admin/dist`; proxies `/api/*`; security headers + CSP for the SPAs; request body cap |
| `api` | backend image, default command | healthcheck on `/health`; 2 replicas optional for zero-downtime restarts |
| `worker` | backend image, `bun run src/worker.ts` | no ports, healthcheck off |
| `migrate` | `migrate` target of the same Dockerfile, default command `bun run db:deploy` | runs once per deploy (profile `migrate`), as the migrator DB role; also sets the runtime role passwords (D-020) |
| `postgres` | postgres:17-alpine | volume `pg_data`; no host port; roles `c72_migrator`, `c72_app`, `c72_worker`, `c72_platform`, `c72_backup` created by `deploy/postgres-init/` |
| `redis` | redis:7-alpine | `--requirepass`, `--appendonly yes`, `--maxmemory-policy noeviction`; no host port |
| `alloy` | grafana/alloy (profile `monitoring`) | ships container logs + metrics to Grafana Cloud |

All services: `restart: unless-stopped`, json-file logs capped (10 MB × 5).

#### Backend image (`backend/Dockerfile`, D-023)
Built from the repo root. One file, two images:

| Image | Build | Contains | Runs |
|---|---|---|---|
| API and worker | `docker build -f backend/Dockerfile -t click72-backend .` | production dependencies, `src`, `shared`, the bootstrap script; no Prisma CLI, seed or tests | API by default; worker with `bun run src/worker.ts` and the health check disabled |
| Migrations | `docker build -f backend/Dockerfile --target migrate -t click72-backend-migrate .` | all dependencies, the Prisma schema and migrations | `bun run db:deploy` once, then exits |

Both run as the non-root user `bun`. **Migrations never run when the API or worker starts:** with two replicas they would race, and the runtime containers would need the migrator password.

#### Migrations and the first staff account
`deploy/docker-compose.prod.yml` is not created yet; these commands use the service names in the table above.

```bash
# 1. Once per deploy, before starting the new API and worker
docker compose -f deploy/docker-compose.prod.yml --profile migrate run --rm migrate

# 2. Once, after the API is up: create the first Click 72 super admin
docker compose -f deploy/docker-compose.prod.yml exec -it api \
  bun run scripts/bootstrap-platform-admin.ts --email <staff email> --name "<full name>"
```

- `-it` gives the script a terminal, so it can ask for the password without showing it.
- The script prints an `otpauth://` URI **once**. Add it to an authenticator app straight away, then clear the terminal. It holds the MFA secret.
- Use `exec`, not `run`: what a `run` container prints goes to its Docker log, which Alloy ships to Grafana, so the MFA secret would end up there. `exec` output is not logged.
- Another super admin needs `--additional`, and a second person present (docs/04 §4).
- Without a terminal, pass `BOOTSTRAP_ADMIN_PASSWORD` for that one run. Never keep it in `deploy/.env`.

### 2.2 Server setup (`deploy/scripts/server-setup.sh`, safe to re-run)
Ubuntu LTS updates, Docker, firewall (SSH, 80, 443 only), fail2ban, unattended security upgrades, `age`, `rclone`, swap, `deploy` user, `/opt/click72`, backup and metrics folders, cron and logrotate files. SSH: keys only, no root login.

## 3. CI/CD (GitHub Actions)

**On every PR and push to `main`** (`.github/workflows/ci.yml`) — required to merge:
1. `bun install --frozen-lockfile` (root workspaces)
2. Biome check, `tsc --noEmit` for backend, frontend, admin, shared
3. Backend tests with **Postgres 17 + Redis 7 service containers**; migrations applied as `c72_migrator`, tests connect as `c72_app` so RLS really applies; test DB name must end in `_test`
4. `db:lint-rls` and the tenant-isolation suite
5. Prisma migrations ↔ schema drift check (`prisma migrate diff --exit-code`)
6. **OpenAPI contract up to date:** `bun run gen:api` then `git diff --exit-code docs/openapi.json frontend/src/api/schema.d.ts admin/src/api/schema.d.ts`
7. Frontend + admin build; Playwright smoke against the built apps
8. Docker image builds; `docker compose -f deploy/docker-compose.prod.yml config -q`; shellcheck on `deploy/scripts/*.sh`; Alloy config check
9. Security: gitleaks, `bun audit` / OSV-Scanner, Semgrep (custom rules: raw SQL, `dangerouslySetInnerHTML`, missing `requirePermission`); CodeQL weekly; Renovate/Dependabot weekly

**Staging:** on merge to `main`, a workflow SSHes to staging (deploy key, restricted command) and runs `deploy.sh staging <sha>`.
**Production:** `deploy.sh production <tag>` run by the on-call dev after Click 72 approves the release (GitHub environment approval on a `workflow_dispatch`, or manually from the server). Never deploy untested code to production (BP §19.5).

### `deploy/scripts/deploy.sh <env> <ref>`
1. `git fetch` + checkout the tag/sha in `/opt/click72`.
2. Build images (backend, frontend static, admin static) with build-time API base `/api/v1`.
3. **Back up the database** (`backup.sh --pre-deploy`).
4. Run `migrate` once; stop on failure.
5. `docker compose up -d` for api, worker, caddy (rolling api replicas when two are configured).
6. Wait for `/ready`; smoke-test `/health` on all three hosts; print the running version.
7. On failure: re-tag previous images and `up -d` (rollback) — see runbook.

### Migrations (BP §7.2, §19.13)
- Every change is a versioned Prisma migration committed with the code; RLS, grants, triggers and trigram indexes are raw SQL inside the same migration folder.
- **Expand → migrate → contract:** never drop or rename a column in the same release that stops using it.
- Migrations must finish in under a minute on production data; bigger data changes are background backfill scripts in `backend/scripts/` with `--dry-run` by default and `--apply` to run.

### Rollback (BP §12)
App: redeploy the previous tag (< 5 min). Database: because of expand/contract, the previous app works with the new schema; a bad migration gets a forward-fix migration; catastrophic damage → restore the pre-deploy dump (§6). Feature flags switch off a broken feature without a deploy.

## 4. Configuration and secrets
- `backend/src/config/env.ts` parses and validates every variable, reports **all** problems at once and exits. Templates: `.env.example` (local compose), `backend/.env.example`, `deploy/env.prod.example`, `deploy/backup.env.example` — placeholders only.
- Production secrets live only in `/opt/click72/deploy/.env` (mode 600, owned by `deploy`) and in the Click 72 password-manager vault. Never in git, images or logs.
- Rotation steps for every secret: `deploy/docs/rotate-secrets.md` (BP §13).

## 5. Monitoring, logging and alerts (BP §12, §15)
| What | How | Alert |
|---|---|---|
| Uptime | external monitor on `/health` of all three hosts every minute, `/ready` every 5 min | SMS/phone for production |
| Logs | pino JSON → Docker → Alloy → Grafana Loki (14–30 days) | error-rate panels |
| Exceptions | Sentry in backend, worker, frontend, admin; personal-data scrubbing on (Q-17) | new issue / spike |
| Jobs | metrics from docs/06 §6 | as listed there |
| Host | CPU, memory, **disk > 75%** (BP §15 "storage full"), container restarts | email/Slack |
| Database | connections, slow queries (> 500 ms logged), size growth | email/Slack |
| Backups | `backup.sh` writes Prometheus metrics | **no successful backup for 26 h** |
| Security signals | failed-login spikes, webhook signature failures, rate-limit hits, support-grant use | email/Slack |
| Business KPIs (BP §24) | platform dashboard: paying businesses, MRR, leads processed, integration failure rate, reminder success rate | weekly report |

Log rules: one line per request (`requestId`, method, route template, status, duration, `tenantId`, `userId`) — **no bodies, phones, emails, tokens or cookies**. The request id travels into jobs.

## 6. Backups and disaster recovery (BP §13 — mandatory)
| Layer | Policy |
|---|---|
| Nightly | 02:30 IST cron runs `backup.sh`: `pg_dump -Fc` from the postgres container → encrypted with **age** (only the public key is on the server) → `rclone` to the offsite bucket: `daily/` (keep 8), `weekly/` on Sundays (keep 5), `monthly/` on the 1st (keep 6); 3 copies kept locally |
| Pre-deploy | `backup.sh --pre-deploy` before every migration |
| Continuous (Q-18) | optional WAL archiving (WAL-G to the offsite bucket) for point-in-time recovery — recommended before commercial launch |
| Redis | AOF on the volume; not backed up offsite (everything in it can be rebuilt from Postgres) |
| Files | object storage bucket with versioning |
| Server | rebuilt from scratch by `server-setup.sh` + `deploy.sh` + `restore.sh` |

Targets (BP §13): **RPO ≤ 24 h** (nightly dumps; minutes with WAL-G) · **RTO ≤ 8 h** (fresh VPS + restore, rehearsed at ≈ 2 h).

**Restore drills** — "a backup that has never been restored is not a verified backup":
- Before internal launch (gate G3) and then **monthly**: `restore.sh --verify latest` restores into a scratch database, runs `db:verify` (row counts, constraints, sample tenants' lead counts vs metrics) and drops it.
- **Quarterly:** full rehearsal on a fresh VPS. Results recorded in `docs/drills/<date>.md`.

Runbooks (`deploy/docs/`, BP §13, §20 deliverables):
`runbook.md` (first setup, daily operations, deploy, rollback) · `restore-database.md` · `recover-deleted-records.md` (archived leads; single-tenant extract from a backup into a scratch DB and copy back by script) · `server-failure.md` · `rotate-secrets.md` · `restore-integrations.md` · `incident.md` (docs/04 §12) · `offboarding.md` · `move-to-aws.md` (EC2 + RDS + ElastiCache equivalents, same images).

## 7. Failure scenarios (BP §15)
| Problem | Behaviour | Mechanism |
|---|---|---|
| Server goes down | App and queued jobs recover after restart | stateless API; reminders/events in Postgres; reconciler; stuck-claim reset |
| Database unavailable | Clear error; never pretend saved | 503 `SERVICE_UNAVAILABLE`; UI keeps the form and offers retry |
| Redis unavailable | CRM keeps working; background work waits | rate limiter fails open (login lockout stays in DB); `queueWithin` gives up quietly; reconciler catches up |
| Facebook connection expires | Notify admin, ask to reconnect | health check → `expired`, owner notified; events kept for re-processing |
| Google connection fails | Log error, keep event | `webhook_events` failed/dead + retry button |
| Webhook sent twice | No duplicate | unique `external_event_id` |
| Reminder service stops | Pending reminders recovered | rows in Postgres; late rule |
| Email service fails | Record + retry | docs/06 §2 |
| Employee leaves | Deactivate + revoke sessions | docs/04 §2.6 |
| Lead assigned wrongly | Reassign; history kept | append-only `lead_assignments` |
| Lead deleted by accident | Recover | archive + restore (30 days) + backups |
| Payment fails | Grace policy | docs/13 |
| Internet drops | Show unsaved state; no duplicate on retry | Idempotency-Key, disabled buttons, offline banner |
| Invalid phone | Validate and flag | `phoneValid=false` badge |
| Wrong timezone | Business timezone + UTC storage | docs/06 §3.4 |
| External API rate limit | Retry, alert | backoff with jitter, `Retry-After`, health alert |
| Disk full | Monitor + alert | disk > 75% alert; log rotation; backup pruning |

## 8. Cost (BP §22 — confirm with real quotes)
Blueprint allowance: **₹2,100–₹5,000/month**. A single 2–4 vCPU / 8 GB VPS, an offsite backup bucket, email on a free/low tier and free tiers of Grafana Cloud, Sentry and an uptime monitor should fit inside it. A separate staging VPS or AWS managed services (RDS, ElastiCache) would likely exceed it. Record the quoted figure in `history.md` and get Click 72's approval before production (BP §12).

**Trade-off to state plainly:** one server is a single point of failure. The plan covers it with tested restores (RTO ≤ 8 h) and a move-to-AWS path, not with redundancy. If Click 72 needs higher availability, that is the moment to move to managed services.
