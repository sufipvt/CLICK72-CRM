# 10 — Testing & Quality Assurance

BP §16: *no feature is complete merely because it works once on a developer's laptop.*

## 1. Test pyramid

| Layer | Tool | Location | Runs | Owner |
|---|---|---|---|---|
| Unit | `bun test` | `backend/tests/unit/**`, `shared/**/*.test.ts` | every PR | author |
| API integration (real Postgres + Redis, real RLS, app DB role) | `bun test` calling `app.request()` in-process (no port) | `backend/tests/**` | every PR | backend dev |
| Tenant-isolation & permission matrix | generated from the OpenAPI route list | `backend/tests/security/**` | every PR, **blocking** | backend dev |
| Worker/job tests (fake clock) | `bun test` + BullMQ against the test Redis | `backend/tests/worker/**` | every PR | backend dev |
| Component tests | Vitest + Testing Library (Vite-native) | `frontend/src/**/*.test.tsx`, `admin/src/**` | every PR | frontend dev |
| E2E | Playwright (Chromium + WebKit mobile viewport) against the real stack (API, worker, Postgres, Redis) | `e2e/` | PR smoke; full nightly vs staging | frontend dev |
| Accessibility | axe-core in Playwright | `e2e/a11y` | nightly | frontend dev |
| Load | k6 | `load/` | before G3/G4 and growth steps | backend dev |
| Security scans | ZAP baseline/full, Semgrep, audits | CI + sprint end | both |

Test setup: `bun run --cwd backend test` works as typed in any shell, Windows cmd included. `backend/bunfig.toml` preloads `tests/setup.ts`, which sets `NODE_ENV=test` and loads `backend/.env.test` over `backend/.env` (`scripts/prepare-test-db.ts` does the same); CI has no `.env.test` and sets its variables directly. Every test and hook gets 30 s from `bun test --timeout 30000` in the script (a preloaded `setDefaultTimeout` only reaches the first file). Login and account limits run even with `RATE_LIMIT_ENABLED=false`; the test helpers clear their Redis keys before each test.

Test database safety: `bun run test` first runs `scripts/prepare-test-db.ts`, which creates and migrates the database in `DATABASE_URL` **only if its name ends in `_test`** and refuses anything else. Each test file truncates the tables it uses; rate limiting is off in tests (`RATE_LIMIT_ENABLED=false`) except in the rate-limit tests.

Coverage gates: services/policies ≥ 85% lines; overall ≥ 70%. Coverage is a floor, not the goal — each acceptance criterion (§6) needs a named test.

Test data: factories in `backend/tests/factories.ts`; **never real customer data** (BP §19.4). Phone numbers from reserved/fictional ranges.

## 2. Functional test checklist (BP §16.1)

Each line = at least one API integration test + one E2E path for the main flow.

- [ ] Registration (new email, existing email → generic, weak password, verification link expiry/reuse)
- [ ] Login (ok, wrong password, locked, unverified email, MFA on, MFA recovery code)
- [ ] Password recovery (generic response, token expiry 30 min, single use, sessions revoked)
- [ ] Business creation & onboarding defaults (sources, lost reasons, timezone)
- [ ] Employee invitations (send, resend, revoke, expire, accept new user, accept existing user, plan limit)
- [ ] Role permissions (matrix in 01-scope §4.2, every cell)
- [ ] Lead creation (manual, all optional fields, invalid phone flagged, duplicate 409, force by manager, idempotent retry)
- [ ] Lead editing (`If-Match` conflict, salesperson cannot change source/assignee)
- [ ] Lead assignment (to self team only for manager; to deactivated user rejected)
- [ ] Lead reassignment (history kept; open follow-ups + reminders moved; bulk 200 with partial failures)
- [ ] Call outcome recording (each outcome; `other` needs note; invalid_number flags phone)
- [ ] Remarks (append-only; correction remark)
- [ ] Follow-up creation (past time rejected; < 60 min → immediate reminder)
- [ ] Follow-up rescheduling / completion / cancellation
- [ ] Reminder delivery (in-app + email)
- [ ] Lead status changes (new→pending auto; lost needs reason; reopen permission; won attribution)
- [ ] Search (name partial, phone in 5 formats, email case, lead number)
- [ ] Filters & sorting (each, combined, overdue)
- [ ] Reports (fixtures with known answers → exact numbers for every metric in 01-scope §6, in IST and a DST zone)
- [ ] Export (scope respected, allowlisted columns, formula escaping, async > 5,000, audit row)
- [ ] Integrations (website signed + key modes, Google payload, Zapier/Meta bridge payload)
- [ ] Subscription handling (trial → active, failed payment → past_due → read_only → suspended, upgrade/downgrade limits)
- [ ] Archive/restore lead; merge duplicates

## 3. Security test checklist (BP §16.2, §8.9)

Automated (every PR):
- [ ] **Cross-business access** — every route, logged in as business A: (1) B's `tenantId` in the URL → 404; (2) A's `tenantId` with B's record ids → 404; body contains no B data
- [ ] **Employee restrictions** — salesperson ↔ other salesperson's leads/follow-ups/activities; export denied
- [ ] **Manager restrictions** — outside managed teams; cannot invite/deactivate; cannot manage billing
- [ ] **Admin restrictions** — platform admin without grant sees no PII; grant expiry enforced; tenant session can't call `/platform/*`
- [ ] **IDOR** — tampered ids in path, body, bulk arrays, nested (follow-up for lead in other tenant)
- [ ] **SQL injection** — payload corpus in every string filter/search/sort param → 422 or treated as literal
- [ ] **XSS** — stored payloads in name/remarks/message render inert (E2E checks DOM, no alert)
- [ ] **CSRF** — missing `X-C72-Client` / foreign `Origin` → 403
- [ ] **Login abuse** — lockout thresholds, generic errors, timing difference < 50 ms between unknown/known email
- [ ] **Session expiry** — idle, absolute, revoked, deactivated member, password change
- [ ] **Webhook spoofing** — bad signature, stale timestamp, replayed event id, wrong public key, oversized body
- [ ] **Token exposure** — API responses never contain secrets/tokens/hashes (schema snapshot test); grep of the built frontend bundles for secrets/`VITE_` misuse; Sentry/log redaction unit tests
- [ ] **Unauthorised exports** — role, scope, rate limit, signed URL expiry, other user's export id
- [ ] **File access** — logo URL not guessable, expires; non-image upload rejected; polyglot file re-encoded
- [ ] **API permission bypass** — every route has `requirePermission(...)` or `public()` (route-audit test walks `app.routes`)
- [ ] **Mass assignment** — extra fields (`tenant_id`, `status`, `assigned_user_id`) in bodies ignored/rejected
- [ ] **RLS lint** — every tenant table has RLS + FORCE + policy
- [ ] **RLS safety net** — a deliberately unfiltered query inside `withTenant` returns only the current business's rows

Manual / scheduled:
- [ ] OWASP ZAP baseline each sprint; full active scan before G3 and G4 on staging
- [ ] ASVS L2 checklist walkthrough (sheet in `docs/security/asvs-l2.md`) before G3
- [ ] Independent penetration test before G4 (BP §8.9) — scope: app, admin, API, webhooks, tenant isolation, auth

## 4. Integration tests (BP §16.3)
- [ ] Facebook lead (bridge payload; direct: signed Meta webhook + mocked Graph fetch)
- [ ] Google lead (real sample payload incl. `is_test`)
- [ ] Website form (signed + API key)
- [ ] Duplicate webhook delivery (same id ×5 concurrently → 1 lead)
- [ ] Expired tokens (Graph 190) → integration `expired`, owner notified, event re-processable
- [ ] Revoked permissions (Graph 200/10)
- [ ] API timeouts (mock 10 s) → retry with backoff
- [ ] Rate limits (Graph/Email 429 + Retry-After)
- [ ] Invalid payloads → `rejected`, no retry, visible in log
- [ ] Retry behaviour → schedule, dead-letter, manual retry button

Fakes: the email, Meta Graph and Razorpay clients sit behind small adapter interfaces with fake implementations for tests; recorded real payloads (scrubbed) as fixtures.

## 5. Reminder tests (BP §16.4) — fake clock, real DB
- [ ] One-hour reminder fires at T−60 (± one loop)
- [ ] Rescheduled → old cancelled, new fires at new T−60, exactly one delivery
- [ ] Cancelled / completed → none
- [ ] Server restart mid-dispatch (kill worker after claim) → delivered exactly once
- [ ] Duplicate job (two dispatch loops concurrently) → exactly once
- [ ] Failed email → retries 1/5/15 → `failed`; in-app still delivered
- [ ] Late (worker down 2 h) → marked `late`, overdue wording
- [ ] Timezone change of tenant → existing reminders unchanged
- [ ] DST (e.g. `America/New_York`, `Europe/London`): nonexistent time rejected, ambiguous resolved, reminder instant correct
- [ ] Reassignment / deactivation → recipient changes, single delivery
- [ ] 4,000 due in one minute → all sent within 2 min (load test)

## 6. Acceptance criteria (BP §21) → evidence

The release checklist lives in `docs/15-acceptance-checklist.md`; each item links to the test(s) or drill record that proves it. A release candidate is **not ready** while any item lacks evidence.

## 7. UAT (BP §16.6)
- Staging accounts: Owner, Manager, Salesperson ×2, Super Admin (separate emails, MFA on).
- Scripts in `docs/uat/` mirroring real Click 72 workflows: the internal workflows named in BP §24 — with synthetic data shaped like real.
- Run a parallel period (≥ 2 weeks) against the existing workflow before replacing it (BP §24). Track: leads lost? reminders missed? time saved?
- Bugs → GitHub issues with severity labels; launch blocked by any S1/S2.

## 8. Definition of Done (per task / PR)
1. Acceptance test(s) for the task exist and pass (BP §19.12).
2. Security checklist in PR template ticked (04-security G1).
3. API changes: `bun run gen:api` output committed, `05-api-contract.md` updated; schema changes: migration + `03-data-model.md`; decisions in `history.md`.
4. Loading, empty and error states implemented (frontend).
5. Works on 360 px mobile and desktop; keyboard accessible; axe clean.
6. Reviewed and approved by the other developer.
7. Deployed to staging and smoke-tested by the author.
