# STEPS — what we build, in order

One step = one branch = one pull request (AGENTS.md, D-022). Backend steps come first; the matching frontend step starts after its backend step is merged.

| Step | What | Owner | Folders | Needs | Status | PR |
|---|---|---|---|---|---|---|
| 0.1 | Phase 0 security fixes | owner | backend | – | Done | #1 |
| 0.3 | CSRF guard, CORS kept closed | owner | backend | – | Done | #2 |
| 0.1b | Setup fixes: schema drift, LF endings, CI drift check | owner | backend, root, .github | – | Done | #4 |
| 0.2 | Shared rules setup: AGENTS.md, STEPS.md, prompts | owner | root, .agents, docs, .github | – | In review | – |
| 0.4 | Seed data, super-admin bootstrap, Dockerfile | owner | backend | 0.2 | Ready | – |
| 0.5 | Frontend shells: router, TanStack Query, shadcn/ui, layout at 360 px | frontend | frontend, admin | 0.2 | Ready | – |
| 1.x | Phase 1: auth, tenancy, roles (split into steps later) | owner | backend | 0.4 | Not started | – |

**Status values:** Not started · Ready · In progress · In review · Done. Change the row in the same pull request as the work.
