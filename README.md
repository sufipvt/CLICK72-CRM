# Click 72 CRM

Lead management & follow-up CRM for small and medium businesses — a multi-business SaaS owned by Click 72.

> **Status:** Phase 0 (foundation) in progress. Backend: owner + Claude. Frontend: built against the finished backend API. Decisions and open questions: [`history.md`](history.md).

| Part | Stack |
| --- | --- |
| `backend/` | Bun, Hono + zod-openapi, Prisma 7 (Postgres 17, RLS), BullMQ (Redis 7), pino, OpenAPI |
| `frontend/` | Vite, React, TypeScript, React Router, TanStack Query, Tailwind CSS v4, shadcn/ui — `app.click72.com` |
| `admin/` | Same stack — `admin.click72.com` (Click 72 staff) |
| `shared/` | Enums, permission table, limits, error codes, phone/date helpers |
| `deploy/` | Docker Compose + Caddy for one VPS, backup/restore scripts, monitoring |
| `docs/openapi.json` | Generated API contract the frontends build against |

## Start here
1. [`backendPlan.md`](backendPlan.md) — scope, stack, architecture, cross-cutting rules, phases with "Done when"
2. [`history.md`](history.md) — working rules, every decision with its reason, open questions for Click 72
3. [`AGENTS.md`](AGENTS.md) — rules for developers and AI agents (Claude Code reads it through `CLAUDE.md`, Antigravity reads it directly)
4. [`STEPS.md`](STEPS.md) — the build steps, who owns each one and its status
5. [`docs/`](docs) — detailed specs (product scope, architecture, data model, security, API, jobs, integrations, capacity, ops, testing, roadmap, privacy, billing, acceptance checklist)

## At a glance
- **Hosts:** `app.click72.com` (customers) · `admin.click72.com` (Click 72) · `api.click72.com` (webhooks)
- **Sizing:** 100 businesses × up to 20 users, ≤ 50k leads initially; designed for 10× without a rewrite
- **Timeline:** ~11 weeks to internal launch, +2 weeks to commercial readiness, 2 developers

## Setup (available after Phase 0)
```bash
cp .env.example .env                  # docker compose values
cp backend/.env.example backend/.env  # make DATABASE_URL / REDIS_URL passwords match .env
bun install
bun run infra:up                      # Postgres 5435, Redis 6382, Mailpit 8025
bun run --cwd backend db:migrate      # applies migrations, then sets the c72_* role passwords from backend/.env (D-020)
bun run --cwd backend db:seed         # demo businesses; password is SEED_USER_PASSWORD in backend/.env
bun run dev:backend                   # http://localhost:4000 (docs at /openapi)
bun run dev:worker
bun run dev:frontend                  # http://localhost:5173
```

Create a Click 72 staff account (asks for a password, then prints a code for an authenticator app once):
```bash
bun run --cwd backend db:bootstrap-admin --email you@example.com --name "Your Name"
```

Build the backend image (API and worker). Migrations use a separate target; see [`docs/09`](docs/09-infra-deployment-ops.md) §2.1:
```bash
docker build -f backend/Dockerfile -t click72-backend .
```

Host ports are non-standard on purpose to avoid clashing with other local projects.
