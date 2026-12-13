# 11 — Roadmap, Team & Workflow (2 developers)

Phases and their "Done when" lines are defined in [`backendPlan.md`](../backendPlan.md) §8. This file maps them onto a calendar and says who does what.

## 1. Team

| | Dev A — Backend lead | Dev B — Frontend lead |
|---|---|---|
| Owns (BP §18) | Database, auth, tenancy, roles/permissions, lead/assignment/activity/follow-up APIs, reminder engine, integrations & webhooks, duplicates, reports API, billing API, audit, backups, VPS + deploy, backend tests | UI/UX, design tokens, customer app and admin app screens, forms + validation, API client, responsive/mobile, loading/empty/error states, accessibility, E2E tests |
| Shared | API contract review · `history.md` and docs · code review of each other's PRs · security fixes · coordinating schema changes · weekly progress report to Click 72 (BP §18) |

Every PR is reviewed by the other developer (R-7). Both should be able to run, deploy and debug the whole system.

## 2. Working agreement
- **Owner go-ahead per phase** (R-1, R-2). A phase starts with a short plan in its PR description; it ends with a staging demo.
- **Branches:** short-lived `feat/<module>-<thing>`, `fix/…`, `chore/…`, `docs/…` → PR → squash-merge to `main`. No direct pushes; branches live ≤ 3 days; bigger features behind a feature flag.
- **Commits:** Conventional Commits (`feat(leads): duplicate check returns the existing lead`).
- **PR size:** aim < 400 changed lines excluding generated files (`docs/openapi.json`, `schema.d.ts`). PR template = security gate G1.
- **Contract first:** for each module Dev A opens the route definitions (Zod schemas + `createRoute` + stub handlers returning example data) and commits `bun run gen:api`. Dev B builds screens against those generated types and the stubs while Dev A fills in the services. A short handoff note per batch goes to `docs/handoff/<date>.md`.
- **Schema changes:** PR title tagged `[migration]`; one migration PR in flight at a time.
- **Decisions:** anything not obvious from the plan goes into `history.md` (D-xxx with *why*) in the same PR (R-4).
- **Cadence:** 1-week sprints; Monday plan (30 min); daily async stand-up; Friday staging demo to Click 72 + weekly report (done / next / risks / questions needing an answer).
- **Board:** GitHub Projects — Backlog → Ready → In progress → Review → Staging → Done. Each issue lists acceptance criteria and test names. Labels: `module:*`, `security`, `S1–S4`, `blocked`, `needs-owner`.

## 3. Calendar

BP §17 estimates 8–10 weeks with no approval delays. For this scope with two developers: **~11 weeks to internal launch, +2 weeks to commercial readiness**, Meta direct (Phase 10) when Meta approves. Order follows BP §25 priorities.

| Week | Phase (backendPlan §8) | Dev A — backend | Dev B — frontend | Gate |
|---|---|---|---|---|
| 0 | Plan approval + **Phase 0** | Click 72 accounts (docs/09 §1); repo, Bun workspaces, `docker-compose.yml`, env parser, app/index/worker, error envelope, logger, rate limit, health, OpenAPI export + `gen:api`, CI; Prisma multi-file schema, DB roles, RLS helper, `withTenant` **spike**; start Meta Business Verification | Vite + React shells for `frontend/` and `admin/`, Tailwind tokens, shadcn setup, layout (sidebar, top bar, bottom nav at 360 px), routing with `/t/:tenantId`, API client wiring; wireframes for core flows | G0 (plan approved) |
| 1–2 | **Phase 1** | Register/verify/login/logout/reset/MFA/sessions, lockout; tenants, members, invites, roles, teams; `requireTenant`, `requirePermission`; audit; business settings | Auth screens, onboarding, members/invite/deactivate, teams, profile (password, MFA, sessions), business settings | Auth security tests green |
| 3 | **Phase 2** | Sources, lost reasons, counters, leads CRUD, phone normalisation, duplicates, search/filter, idempotency, archive | Lead list (table + mobile cards, filters, sort, paging), add lead with duplicate dialog, lead detail layout | Isolation suite covers lead routes |
| 4 | **Phase 3** | Activities (append-only), Log-call transaction, status rules, assignment + bulk + history, auto-assign, duplicate queue + merge | Timeline, Log-call sheet with click-to-call return, status change (lost reason), assign/bulk assign, duplicates review | — |
| 5 | **Phase 4** | Follow-ups, reminders table + dispatcher, reconciler, notifications, email, deactivation handover | Follow-up lists (today/overdue/upcoming), calendar, forms, notification bell + page, preferences | Reminder tests (docs/10 §5) green |
| 6 | **Phase 5** | Report queries + fixtures, recent activity, exports (stream + background), audit log API | Dashboards (owner/manager/salesperson), reports + charts, export UI, audit log page | Report fixtures exact |
| 7 | **Phase 6** | Integrations, webhook events + worker, retries, dead events, health, test events | Integrations page (tiles, setup steps, key reveal/rotate, events log, retry), customer setup docs | Integration tests (docs/10 §4) green |
| 8 | **Phase 7** | Platform auth (MFA), businesses, counts, support grants, plans, health metrics, announcements, flags | Admin app screens | Grants audited end to end |
| 9 | **Phase 8** (part 1) | Security pass (ZAP full, ASVS L2 sheet, Semgrep), k6 load tests + fixes; VPS setup, Caddy, `deploy.sh`, `backup.sh`, **first restore drill**, Alloy + alerts, runbook | Accessibility pass, mobile polish, error/empty/offline states, full E2E, UAT scripts | **G3** |
| 10 | **Phase 8** (part 2) — internal launch | Production deploy; onboard the internal workflows named in BP §24 | UAT support, quick fixes, in-app help | Parallel run with the old workflow ≥ 2 weeks |
| 11 | Stabilise | Fixes from real use; retention job; erase/export lead (privacy); CSV import if Q-04 says yes | Fixes; admin user guide (BP §20) | No S1/S2 open |
| 12–13 | **Phase 9** | Razorpay billing, plan limits, status machine, invoices (Q-11), WAL-G (Q-18), external pentest fixes | Billing screens, plan pages, legal pages, onboarding polish | **G4** → first paying customer |
| later | **Phase 10** (V1.1) | Meta OAuth, page subscription, Graph fetch, token health | Connect-Facebook flow | Meta approval |

Buffer: weeks 11–13 absorb slippage. If behind, cut in this order: admin-app polish → calendar view → background exports (cap at 5,000 streamed) → merge tool (keep dismiss). **Never cut:** tenant isolation, permissions, reminder reliability, backups + restore drill, audit (BP §25).

## 4. Milestones for the weekly report
M0 plan approved · M1 staging live with login (wk 2) · M2 leads + history usable (wk 4) · M3 reminders reliable (wk 5) · M4 integrations live on staging (wk 7) · M5 G3 passed (wk 9) · M6 internal launch (wk 10) · M7 G4 passed / commercial (wk 13).

## 5. Risks
| Risk | Impact | Mitigation |
|---|---|---|
| Meta Business Verification / App Review delays | Direct Meta late | Zapier/Pabbly bridge in V1; paperwork starts week 0 |
| Prisma 7 + RLS + `SET LOCAL` on Bun misbehaves | Tenancy layer slips | Spike in week 0; fallback: tenant queries through a thin SQL builder (Kysely) on the same `pg` pool, Prisma kept for migrations — record as a D-entry |
| Bun incompatibility in a needed library | Rework | Test any new library on Bun before adopting; Hono also runs on Node if needed |
| Single VPS failure | Outage | Nightly offsite backups, scripted rebuild, monthly restore drills, move-to-AWS doc |
| Two-person bus factor | Stalls | Cross-review, runbook, docs in every PR |
| Scope creep (V2 asks) | Missed dates | BP §2.2 list; only via `history.md` with owner approval |
| Hosting cost above BP allowance | Budget | Quote in week 0 (Q-01) |
| Reminder email deliverability | Missed follow-ups | SPF/DKIM/DMARC from week 0; in-app reminders always; bounce monitoring |
| Report formulas disputed late | Rework | Formulas fixed in docs/01 §6 and approved at M0 (Q-14) |
