# STEPS — what we build, in order

One step = one branch = one pull request (AGENTS.md, D-022). Backend steps come first; the matching frontend step starts after its backend step is merged.

| Step | What | Who | Folders | Needs | Status | PR |
|---|---|---|---|---|---|---|
| 0.1 | Phase 0 security fixes | backend developer | backend | – | Done | #1 |
| 0.3 | CSRF guard, CORS kept closed | backend developer | backend | – | Done | #2 |
| 0.1b | Setup fixes: schema drift, LF endings, CI drift check | backend developer | backend, root, .github | – | Done | #4 |
| 0.2 | Shared rules setup: AGENTS.md, STEPS.md, prompts | backend developer | root, .agents, docs, .github | – | Done | #5 |
| 0.4 | Seed data, super-admin bootstrap, Dockerfile | backend developer | backend, shared, docs, root, .github | 0.2 | Done | #6 |
| 0.5 | Frontend shells: router, TanStack Query, shadcn/ui, layout at 360 px | frontend developer | frontend, admin | 0.2 | Done | #8 |
| 1.1 | Login, sessions, /me, route audit | backend developer | backend, docs, root | 0.4 | Done | #7 |
| 1.1f | Login screen (sign in, sign out, who am I; handoff `docs/handoff/1.1-auth.md`) | frontend developer | frontend | 1.1, 0.5 | Done | #11 |
| 1.2 | Business access checks (requireTenant, requirePermission), tenant-isolation suite, business settings, lead sources, lost reasons | backend developer | backend, shared, docs, root | 1.1 | Done | #12 |
| 1.2f | Settings screens: business profile and settings, lost reasons, lead sources; suspended / read-only states (handoff `docs/handoff/1.2-business-settings.md`) | frontend developer | frontend | 1.2, 1.1f | Done | #13 |
| 1.3 | Email sending (worker), register with new business, verify email, forgot/reset password | backend developer | backend, shared, docs, root | 1.2 | Done | #14 |
| 1.3f | Sign-up, verify and password reset screens (handoff `docs/handoff/1.3-signup-email.md`) | frontend developer | frontend | 1.3, 1.1f | Done | #15 |
| 1.4 | Invites, members, roles, teams, deactivate/reactivate | backend developer | backend, shared, docs, root | 1.3 | Done | #16 |
| 1.4f | Team screens and accept-invite page (handoff `docs/handoff/1.4-team.md`) | frontend developer | frontend | 1.4, 1.3f | Done | #17 |
| 1.5 | MFA (setup, login code, recovery codes, step-up), password change, sessions list | backend developer | backend, shared, docs, root | 1.4 | Done | #18 |
| 1.5f | Security screens: two-step login, step-up, password, sessions (handoff `docs/handoff/1.5-security.md`) | frontend developer | frontend | 1.5, 1.4f | Done | #19 |
| 1.6 | Staff (admin app) login with mandatory MFA | backend developer | backend, shared, docs, root | 1.5 | Done | #20 |
| 1.6f | Admin app sign-in and code screens (handoff `docs/handoff/1.6-staff-login.md`) | frontend developer | admin | 1.6 | Done | #21 |
| 2.1 | Add a lead and open it: phone normalisation, lead numbers, duplicate rules, Idempotency-Key, lead scope policy, isolation fixtures for leads | frontend developer | backend, shared, docs, root | 1.6 | In review | – |
| 2.1f | Add-lead form with duplicate dialog, lead detail layout | frontend developer | frontend | 2.1 | In review | #24 |
| 2.2 | Lead list: filters, sort, cursor paging, search (name, phone, email, lead number), top-bar quick search | either developer | backend, docs, root | 2.1 | Not started | – |
| 2.2f | Lead list (table on laptop, cards on phone), filters, sort, paging, quick search | either developer | frontend | 2.2, 2.1f | Not started | – |
| 2.3 | Edit a lead (`PATCH` with `If-Match`), archive and restore | either developer | backend, docs, root | 2.2 | Not started | – |
| 2.3f | Edit lead, archive/restore, archived filter | either developer | frontend | 2.3, 2.2f | Not started | – |
| 2.4 | Lead upload from CSV (Excel "Save as CSV"): owner only, up to 5,000 rows, column matching, row-by-row preview with errors and duplicates, then save; same phone and duplicate rules as 2.1 (Q-04, D-031) | either developer | backend, shared, docs, root | 2.3 | Not started | – |
| 2.4f | Upload screen: pick a file, match columns, preview, save | either developer | frontend | 2.4, 2.3f | Not started | – |

**Who does what:** both developers can take backend and frontend steps (D-031). A row that says "either developer" is open: whoever starts it writes their role in the Who column in their branch. A step still touches only the folders in its row, and a frontend step starts only after its backend step is merged. The backend developer reviews every pull request.

**Status values:** Not started · Ready · In progress · In review · Done. Change the row in the same pull request as the work.
