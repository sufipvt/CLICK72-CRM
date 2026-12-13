## What & why
<!-- One or two sentences. Link the issue and the plan section / D-number. -->

## How to test
1.
2.

## Checklist — security gate G1 (docs/04-security.md §10)
- [ ] New routes have `requirePermission(...)` or `public()`; tenant routes sit under `/t/{tenantId}`
- [ ] Record access goes through the module policy (`scopeWhere` / `assertCan`); no ad-hoc role checks
- [ ] Database access only inside `withTenant` / `asWorker` / `asPlatform`; new tenant tables have RLS + FORCE + policy + composite FKs (`db:lint-rls` green)
- [ ] Inputs validated with strict Zod schemas; no request body spread into Prisma
- [ ] No unsafe raw SQL; sort/filter from allow-lists
- [ ] No secrets, tokens, phones, emails or payloads in logs, Sentry or responses
- [ ] `audit(tx, …)` for sensitive actions (docs/04 §11), inside the same transaction
- [ ] Creates accept `Idempotency-Key`; jobs added after commit with `queueWithin` and a deterministic `jobId`
- [ ] Tenant-isolation suite green (no skipped routes)

## Checklist — Definition of Done (docs/10-testing-qa.md §8)
- [ ] Tests added: <!-- names -->
- [ ] `bun run gen:api` run and `docs/openapi.json` + generated types committed (if routes changed)
- [ ] `[migration]` in title if schema changed; `docs/03-data-model.md` updated; expand/contract respected
- [ ] `history.md` updated if a decision was made or changed
- [ ] Loading / empty / error states; works at 360 px; keyboard accessible
- [ ] New dependency explained (why, and what we'd do without it)
- [ ] Nothing from the V1 exclusions list (BP §2.2)
