# 15 — Release Acceptance Checklist (BP §21)

"The CRM cannot be considered ready merely because the dashboard looks complete." Each item needs **evidence**: a test id, a drill record, or a link. Fill the Evidence column for the release candidate; any blank = not ready.

## Core functionality
| ✓ | Criterion | Evidence (test / record) |
|---|---|---|
| ☐ | Business can register and log in | `e2e/auth/register-login.spec.ts`, `backend/tests/auth/*.test.ts` |
| ☐ | Business can create employee accounts | `e2e/employees/invite.spec.ts` |
| ☐ | Employees have correct role permissions | `backend/tests/security/permission-matrix.test.ts` |
| ☐ | Business can add leads manually | `e2e/leads/create.spec.ts` |
| ☐ | Business can view all permitted leads | `backend/tests/leads/scope.test.ts` |
| ☐ | Leads can be assigned and reassigned | `backend/tests/assignments/*.test.ts` |
| ☐ | Call outcomes can be recorded | `backend/tests/activities/log-call.test.ts` |
| ☐ | Remarks are stored in activity history | `backend/tests/activities/append-only.test.ts` |
| ☐ | Follow-ups can be scheduled | `backend/tests/follow-ups/*.test.ts` |
| ☐ | One-hour reminders are generated reliably | `backend/tests/worker/reminders/*.test.ts` + load `reminder_spike` result |
| ☐ | Pending and overdue leads are visible | `e2e/follow-ups/lists.spec.ts` |
| ☐ | Won and lost statuses work | `backend/tests/leads/status.test.ts` |
| ☐ | Duplicate checking works | `backend/tests/duplicates/*.test.ts` |
| ☐ | Search and filters work | `backend/tests/leads/search-filters.test.ts` |
| ☐ | Reports show accurate figures | `backend/tests/reports/fixtures.test.ts` (exact numbers) |
| ☐ | Data export works with proper permissions | `backend/tests/exports/*.test.ts` |

## Integrations
| ☐ | Website form integration works | `backend/tests/webhooks/website.test.ts` + staging manual test log |
| ☐ | Meta integration works for an authorised test account | bridge: staging log; direct (V1.1): test page log |
| ☐ | Google integration works for an authorised test account | Google "Send test data" log on staging |
| ☐ | Expired connections are detected | `backend/tests/worker/integrations/health.test.ts` |
| ☐ | Failed webhook events are logged | `backend/tests/webhooks/failures.test.ts` |
| ☐ | Repeated webhook delivery does not create duplicates | `backend/tests/webhooks/idempotency.test.ts` + load `ad_burst` |
| ☐ | Manual lead entry works during integration failures | `e2e/leads/create-while-integration-down.spec.ts` |

## Security
| ☐ | Business A cannot access Business B's data | `backend/tests/security/tenant-isolation.test.ts` (all routes) + pentest report |
| ☐ | Salespeople cannot access unauthorised records | `backend/tests/security/scope-matrix.test.ts` |
| ☐ | API permissions are checked server-side | route audit test + pentest |
| ☐ | Passwords are securely hashed | `backend/tests/auth/hashing.test.ts` (argon2id params) |
| ☐ | Tokens are protected | response-schema snapshot + log redaction tests |
| ☐ | Audit logs are recorded | `backend/tests/audit/*.test.ts` |
| ☐ | Production runs over HTTPS | SSL Labs report (A or better) + HSTS header check |
| ☐ | Backups are configured | host settings screenshot + backup job log |
| ☐ | Backup restoration has been tested | `docs/drills/<date>-restore.md` |
| ☐ | Critical and high-severity issues resolved | scan reports + pentest retest letter |
| ☐ | No secrets in frontend code or logs | CI grep + gitleaks + sample-day log review |

## Operational readiness
| ☐ | Production deployment successful | deploy run link |
| ☐ | Monitoring is active | Sentry + uptime dashboards |
| ☐ | Error alerts are configured | test alert received |
| ☐ | Database backups are verified | latest monthly drill |
| ☐ | Developer documentation handed over (BP §20 list) | §below |
| ☐ | Click 72 has full source code access | GitHub org owner screenshot |
| ☐ | Internal users have tested the application | UAT sign-off `docs/uat/signoff.md` |
| ☐ | No critical bugs remain | GitHub filter `label:S1 is:open` = 0 |

## Handover deliverables (BP §20)
| ☐ | Source code (GitHub org) | ☐ | Database schema (03 + Prisma) | ☐ | Migration files |
|---|---|---|---|---|---|
| ☐ | API documentation (OpenAPI + 05) | ☐ | Frontend setup guide (`frontend/README.md`) | ☐ | Backend setup guide (`backend/README.md`) |
| ☐ | `.env.example` | ☐ | Deployment instructions (09) | ☐ | Backup & restore instructions (runbooks) |
| ☐ | Integration setup docs (07 + customer docs) | ☐ | Admin user guide (`docs/guides/admin.md`) | ☐ | Known issues list (`docs/known-issues.md`) |
| ☐ | Test cases (10 + test suites) | ☐ | Architecture diagram (02 §3) | | |
