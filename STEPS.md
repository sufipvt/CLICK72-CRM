# STEPS — what we build, in order

One step = one branch = one pull request (AGENTS.md, D-022). Backend steps come first; the matching frontend step starts after its backend step is merged.

| Step | What | Who | Folders | Needs | Status | PR |
|---|---|---|---|---|---|---|
| 0.1 | Phase 0 security fixes | backend | backend | – | Done | #1 |
| 0.3 | CSRF guard, CORS kept closed | backend | backend | – | Done | #2 |
| 0.1b | Setup fixes: schema drift, LF endings, CI drift check | backend | backend, root, .github | – | Done | #4 |
| 0.2 | Shared rules setup: AGENTS.md, STEPS.md, prompts | backend | root, .agents, docs, .github | – | Done | #5 |
| 0.4 | Seed data, super-admin bootstrap, Dockerfile | backend | backend, shared, docs, root, .github | 0.2 | Done | #6 |
| 0.5 | Frontend shells: router, TanStack Query, shadcn/ui, layout at 360 px | frontend | frontend, admin | 0.2 | In review | #8 |
| 1.1 | Login, sessions, /me, route audit | backend | backend, docs, root | 0.4 | In review | – |
| 1.1f | Login screen (sign in, sign out, who am I; handoff `docs/handoff/1.1-auth.md`) | frontend | frontend | 1.1, 0.5 | Not started | – |
| 1.2 | Business access checks (requireTenant, requirePermission), tenant-isolation suite, business settings, lead sources, lost reasons | backend | backend | 1.1 | Not started | – |
| 1.3 | Email sending (worker), register with new business, verify email, forgot/reset password | backend | backend | 1.2 | Not started | – |
| 1.4 | Invites, members, roles, teams, deactivate/reactivate | backend | backend | 1.3 | Not started | – |
| 1.5 | MFA (setup, login code, recovery codes, step-up), password change, sessions list | backend | backend | 1.4 | Not started | – |
| 1.6 | Staff (admin app) login with mandatory MFA | backend | backend | 1.5 | Not started | – |

**Status values:** Not started · Ready · In progress · In review · Done. Change the row in the same pull request as the work.
