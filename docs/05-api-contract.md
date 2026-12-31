# 05 — API Contract (v1)

The committed, generated **`docs/openapi.json`** is the contract (interactive docs at `/openapi` outside production). This file defines the conventions and the endpoint inventory. **Backend proposes, frontend reviews, both approve** before a module is implemented (BP §18). Rules for keeping the spec current: backendPlan §10.

## 1. Conventions
- Prefix `/api/v1`. JSON only (`application/json; charset=utf-8`), except CSV export and raw-body webhooks.
- **camelCase** field names. IDs are UUID strings. Times are ISO-8601 UTC (`2026-12-02T06:30:00Z`); the frontend shows them in the business's timezone.
- **Tenant routes** live under `/api/v1/t/{tenantId}/…`. The server checks the caller's membership on every request (D-005). Not a member → 404.
- Auth is the session cookie (same origin through Caddy). Every non-GET request must send `X-C72-Client: 1`; an `Origin` header, when present, must be ours.
- Creates accept `Idempotency-Key: <8–100 chars [A-Za-z0-9_-]>`; a repeat returns the original result with **200** instead of **201** (D-009).
- Lead PATCH sends `If-Match: "<version>"`; stale → **409 `VERSION_CONFLICT`**.
- Lists: `?limit=25&cursor=…` (max 100) → `{ "items": [...], "nextCursor": "…" | null }`. Totals only where cheap (`?withTotal=true`).
- Sort via `sort=createdAt:desc` from a per-route allow-list. Empty query values (`?status=`) count as not sent.
- Responses never include `tenantId` internals, password/token hashes, secrets, or fields beyond the caller's permission.

### 1.1 Error envelope (D-007)
Every non-2xx response:
```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Please fix 2 things below.",
    "fields": [
      { "path": "phone", "message": "Enter a valid mobile number. This one has 9 digits." },
      { "path": "lostReasonId", "message": "Choose why the lead was lost." }
    ],
    "requestId": "01J…"
  }
}
```
`requestId` equals the `X-Request-Id` response header. `fields` is present for 422.

### 1.2 Error codes (`shared/errors.ts`; add new ones there, never inline)
| HTTP | code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | malformed JSON, bad headers |
| 401 | `UNAUTHENTICATED` | no/expired session |
| 401 | `MFA_REQUIRED` | the session has not passed its sign-in code yet, or a step-up route needs a fresh proof (then `fields: [{ path: "stepUp" }]`, D-029) |
| 403 | `FORBIDDEN` | member without the permission, or missing `X-C72-Client` / bad Origin |
| 403 | `TENANT_SUSPENDED` / `TENANT_READ_ONLY` | billing/platform state |
| 403 | `MFA_SETUP_REQUIRED` | the business requires two-step login and the caller has none; `/me/*` still works so they can turn it on (D-029) |
| 403 | `PASSWORD_CHANGE_REQUIRED` | invited/admin-created account must set a password first |
| 404 | `NOT_FOUND` | missing, **or not yours** (other business, outside your scope) |
| 409 | `DUPLICATE_LEAD` | phone match on manual create (`error.existing` `{ id, leadNumber, displayNumber, customerName, status, assigneeName }` only when the existing lead is in scope; omitted otherwise) |
| 409 | `CONFLICT` | state change not allowed (e.g. complete a cancelled follow-up) |
| 409 | `VERSION_CONFLICT` | stale `If-Match` |
| 413 | `PAYLOAD_TOO_LARGE` | body over limit |
| 422 | `VALIDATION_FAILED` | see `fields` |
| 422 | `PLAN_LIMIT_REACHED` | e.g. max users |
| 429 | `RATE_LIMITED` / `ACCOUNT_LOCKED` | with `Retry-After` |
| 500 | `INTERNAL_ERROR` | details only in logs/Sentry |
| 503 | `SERVICE_UNAVAILABLE` | database down — never pretend a save worked (BP §15) |

## 2. Endpoint inventory
"Perm" = permission key from docs/01 §4.2; record scope (own / team / all) is applied by the module policy on top.

### Auth & me (no tenant in path)
| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/auth/register` | public | `{ name, email, password, businessName, timezone?, country? }` → 202 `{ message }` always; user + business (trial, defaults) + owner membership; queues verification; never signs in |
| POST | `/auth/verify-email` | public | `{ token }` → 204; bad/expired/used → 422 (`fields.token`) |
| POST | `/auth/resend-verification` | public | `{ email }` → 202 `{ message }` always; rate-limited |
| POST | `/auth/login` | public | `{ email, password }` → cookie; `{ mfaRequired: true }` if MFA is on |
| POST | `/auth/mfa` | session-or-mfa-pending | `{ code }` or `{ recoveryCode }` → `{ recoveryCodesLeft }` + new cookie |
| POST | `/auth/logout` | session | ends this session |
| POST | `/auth/forgot-password` | public | `{ email }` → 202 `{ message }` always |
| POST | `/auth/reset-password` | public | `{ token, password }` → 204; ends all sessions; never signs in; bad link → 422 (`fields.token`), weak password → 422 (`fields.password`) |
| POST | `/auth/invitations/lookup` · `/auth/invitations/accept` | public | lookup `{ token }` → `{ businessName, roleName, email, accountExists }`; accept `{ token, name?, password? }` → `{ tenantId, newAccount }`. No account: name + password create a verified account and set the session cookie. Account exists: caller must be signed in as it, else 401 "Sign in as j•••@example.com to accept." Bad/expired/used/revoked → 422 (`fields.token`); 30/IP/hour (D-028) |
| GET | `/me` | session | user, memberships `[{ tenantId, tenantName, role, permissions, timezone, country }]` |
| PATCH | `/me` | session | `{ name }` → `/me` body. Phone is per business; notification preferences come later |
| POST | `/me/password` | session | `{ currentPassword, newPassword }` → 204 + new cookie; other sessions end |
| POST | `/me/step-up` | session | `{ code }` / `{ recoveryCode }` (MFA on) or `{ password }` (MFA off) → `{ recoveryCodesLeft }` + new cookie; covers step-up routes for 5 min |
| POST | `/me/mfa/setup` · `/me/mfa/enable` | session | setup `{ password }` → `{ otpauthUri, secret }`; enable `{ code }` → `{ recoveryCodes }` + new cookie |
| POST | `/me/mfa/disable` · `/me/mfa/recovery-codes` | session+step-up | disable → 204 (409 while a business requires MFA); recovery-codes → `{ recoveryCodes }` |
| GET | `/me/sessions` · DELETE `/me/sessions/{id}` · POST `/me/sessions/sign-out-others` | session | list `{ items: [{ id, createdAt, lastSeenAt, userAgent, ip, current }], nextCursor: null }`; delete → 204 (not yours → 404); sign-out-others → `{ signedOut }` |

"Auth" values are the route's `x-c72-access` marker in `docs/openapi.json` (docs/04 §3): `public`, `session`, `session-or-mfa-pending`, `platform`, `platform-or-mfa-pending`; a `+step-up` suffix (e.g. `session+step-up`, `permission:user.deactivate+step-up`) means the session must also have stepped up in the last 5 minutes (D-029).

#### Built in step 1.5 (D-029)
- **Wrong codes.** `/auth/mfa` and `/me/step-up`: every wrong, reused or unknown code or recovery code → **422** `VALIDATION_FAILED` "That code didn't work. Check it and try again." (`fields.code`). Each counts toward the sign-in limits (429 `RATE_LIMITED` / `ACCOUNT_LOCKED` as at login). The 5th on one session ends it → **401** `UNAUTHENTICATED` "Too many wrong codes. Please sign in again."
- **Wrong password** on `/me/password` (`fields.currentPassword`), `/me/step-up` and `/me/mfa/setup` (`fields.password`) → **422**, counted the same way.
- **Step-up required** → **401** `MFA_REQUIRED` with `fields: [{ "path": "stepUp", "message": "Confirm it's you to continue." }]`. The sign-in code step's 401 `MFA_REQUIRED` has no `fields`.
- **New cookie** (the old token stops working at once): `/auth/mfa`, `/me/step-up`, `/me/mfa/enable`, `/me/password`. `/me/mfa/enable` and `/me/password` also end every other session.
- **Secret and recovery codes** appear only in the setup / enable / recovery-codes responses that create them.
- `/me/mfa/setup` when MFA is already on → 409; `/me/mfa/enable` with nothing set up → 409; `/auth/mfa` on a session that already passed → 409.

#### Built in step 1.1 (exact shapes)
**`POST /api/v1/auth/login`** — public. Body (strict; unknown keys → 422): `{ "email": string ≤ 254, trimmed, case-insensitive, "password": string 1–128 }`.
- **200** `{ "mfaRequired": boolean }` + `Set-Cookie: __Host-c72_sid=<token>; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=604800` (local plain HTTP: name `c72_sid`, no `Secure`). A cookie already present is revoked first. `mfaRequired: true` → the session works only for logout and, from step 1.5, `POST /auth/mfa`.
- **401** `UNAUTHENTICATED` "Email or password is incorrect." — wrong email, wrong password, inactive account; identical in every case.
- **429** `RATE_LIMITED` + `Retry-After` — 30 attempts / IP / 15 min, or 5 failures / account+IP / 15 min.
- **429** `ACCOUNT_LOCKED` + `Retry-After` — 10 failures / account / hour lock it for 1 h; shown only after the right password.
- **403** `FORBIDDEN` (no `X-C72-Client: 1` / bad Origin) · **422** `VALIDATION_FAILED`.

**`POST /api/v1/auth/logout`** — session or MFA-pending session. No body. **204** and the cookie is cleared (`Max-Age=0`); only this session ends. **401** without a live session · **403** without `X-C72-Client: 1`.

**`GET /api/v1/me`** — session. **200**:
```json
{
  "user": { "id": "uuid", "name": "Demo Owner", "email": "owner@demo.click72.test", "emailVerified": true, "mfaEnabled": false },
  "memberships": [
    { "tenantId": "uuid", "tenantName": "Demo Business", "role": "owner", "permissions": ["lead.view", "…"], "timezone": "Asia/Kolkata", "country": "IN" }
  ]
}
```
`memberships`: active memberships in businesses that are not closed (suspended / read-only ones are listed; their `/t/{tenantId}` routes answer 403 from step 1.2), sorted by `tenantName`; `permissions` sorted; may be empty. **401** `UNAUTHENTICATED` (no / ended session) or `MFA_REQUIRED` (code step not done).

### Business settings — `/t/{tenantId}`
| GET | `/t/{tenantId}` | any member | business profile |
| PATCH | `/t/{tenantId}` | `settings.manage` | name, contacts, timezone, country, settings; turning `settings.mfaRequired` on without MFA yourself → 422 (`fields` `settings.mfaRequired`) |
| POST | `/t/{tenantId}/logo` | `settings.manage` | multipart ≤ 1 MB — **not built yet** (needs object storage) |
| GET · POST · PATCH | `/t/{tenantId}/lost-reasons[/{id}]` | read: member · write: `settings.manage` | no delete (deactivate) |
| GET · POST · PATCH | `/t/{tenantId}/lead-sources[/{id}]` | read: member · write: `settings.manage` | auto-assign settings |

Every business route first answers the access rules in docs/04 §3 (404 outside the business, 403 `TENANT_SUSPENDED` / `TENANT_READ_ONLY` / `FORBIDDEN`). Shapes (step 1.2; `docs/openapi.json` is the source of truth):
- **Profile** `{ id, name, businessEmail|null, businessPhone|null, timezone, defaultCountry, address|null, status, settings }`; `address` = `{ line1?, line2?, city?, state?, postalCode? }`; `settings` = `{ reminderDefaultMin, duplicatePolicy, allowManagerExport, mfaRequired, leadNumberPrefix }` with defaults filled in.
- **PATCH profile**: any subset of those fields except `id`/`status`; `settings` keys merge into the stored ones; unknown keys → 422. Timezone: a named IANA zone (`Area/City`) or `UTC`, no offsets; old names stored as current. Country: ISO 3166-1 alpha-2 in capitals. Returns the profile.
- **Lost reason** `{ id, label, requiresNote, isActive, sortOrder, isSystemKey: "duplicate"|"invalid_enquiry"|null }`. POST `{ label, requiresNote?, sortOrder? }` (Idempotency-Key; sortOrder defaults to the end). PATCH `{ label?, requiresNote?, isActive?, sortOrder? }`; `isActive: false` on a system reason → 422.
- **Lead source** `{ id, name, type, status: "active"|"inactive", autoAssignMode: "none"|"round_robin"|"fixed_user", autoAssignTeamId|null, autoAssignUserId|null }` (`autoAssignUserId` is a membership id). POST `{ name, type, status?, autoAssignMode?, autoAssignTeamId?, autoAssignUserId? }` (Idempotency-Key); PATCH the same fields, all optional. round_robin needs a team of this business, fixed_user an active member; otherwise 422 with `fields`.
- Lists are `{ items, nextCursor: null }` (short lists, no paging). Same name or label in any case → 409 `CONFLICT`. Writes are audited (`tenant.updated`, `lost_reason.*`, `lead_source.*`).

### People
| GET | `/t/{tenantId}/members` | `user.view` + scope | filters `role, status, teamId`; cursor, oldest first. Item: `membershipId, userId, name, email, displayName, phone, role, status, teams [{ id, name, isManager }], joinedAt` |
| GET | `/t/{tenantId}/members/{id}` | `user.view` + scope | `{id}` = membership id; out of scope → 404. Workload/performance summary comes with reports (Phase 4) |
| PATCH | `/t/{tenantId}/members/{id}` | `user.change_role` + step-up | `{ roleKey?, teamIds? }`; owner not grantable (422), own role (403), last owner (409) |
| POST | `/t/{tenantId}/members/{id}/deactivate` | `user.deactivate` + step-up | `{ handoverUserId \| null }`; open leads/follow-ups → 409 until Phase 3 handover; self 403, last owner 409 |
| POST | `/t/{tenantId}/members/{id}/reactivate` | `user.deactivate` | same role, no teams; plan limit later |
| GET | `/t/{tenantId}/invitations` | `user.invite` | open invites `{ id, email, role, team, invitedByName, expiresAt }` |
| POST | `/t/{tenantId}/invitations` | `user.invite` | Idempotency-Key; `{ email, roleKey, teamId? }`; owner → 422; already a member → 409; 50/business/day; plan limit later |
| POST | `/t/{tenantId}/invitations/{id}/resend` · `/revoke` | `user.invite` | resend → 201 new invitation (old link dead); revoke → 204; not open → 409 |
| GET | `/t/{tenantId}/teams` | member | `{ id, name, memberCount }` |
| POST · PATCH | `/t/{tenantId}/teams[/{id}]` | `team.manage` | `{ name }`; POST takes Idempotency-Key; same name → 409 |
| PUT | `/t/{tenantId}/teams/{id}/members` | `team.manage` | `{ members: [{ membershipId, isManager }] }` replaces the list; active members of this business only (422 with fields) |
| GET | `/t/{tenantId}/roles` | member | system roles `{ key, name, permissions }` |

### Leads
| GET | `/t/{tenantId}/leads` | `lead.view` | `q, status[], assignee (uuid\|unassigned\|me), source[], createdFrom/To, followUpFrom/To, overdue, team, possibleDuplicate, archived, sort, limit, cursor` |
| POST | `/t/{tenantId}/leads` | `lead.create` | Idempotency-Key; `force: true` needs `lead.create_despite_duplicate`; 201 or 409 `DUPLICATE_LEAD` |
| GET | `/t/{tenantId}/leads/{id}` | scope | lead + source + assignee + open follow-ups + counts |
| PATCH | `/t/{tenantId}/leads/{id}` | `lead.update_fields` | `If-Match` |
| POST | `/t/{tenantId}/leads/{id}/status` | `lead.update_status` (+ `lead.reopen`) | `{ status, lostReasonId?, lostNote?, remark? }` |
| POST | `/t/{tenantId}/leads/{id}/assign` | `lead.assign` | `{ userId \| null, reason? }`; target must be assignable by caller |
| POST | `/t/{tenantId}/leads/bulk-assign` | `lead.bulk_assign` | `{ leadIds (≤200), userId, reason? }` → per-id results |
| POST | `/t/{tenantId}/leads/{id}/archive` · `/restore` | `lead.archive` | |
| GET | `/t/{tenantId}/leads/{id}/activities` | scope | cursor, type filter |
| POST | `/t/{tenantId}/leads/{id}/activities` | `activity.create` | **Log call** in one transaction: `{ type: "call"\|"remark", callOutcome?, remarks?, followUp?: { scheduledAt, reminderOffsetMin, type, note }, statusChange?: {…} }` |
| GET | `/t/{tenantId}/leads/{id}/assignments` | owner/manager | history |
| GET | `/t/{tenantId}/leads/{id}/enquiries` | scope | repeat enquiries |
| GET | `/t/{tenantId}/duplicates` | owner/manager | possible-duplicate queue |
| POST | `/t/{tenantId}/duplicates/{id}/dismiss` · `/t/{tenantId}/leads/{id}/merge` | owner/manager | `{ intoLeadId }` |
| GET | `/t/{tenantId}/search?q=` | member | top-bar quick search over visible leads (10 results) |

#### Built in step 2.1 (exact shapes)
- **`POST /api/v1/t/{tenantId}/leads`** (`lead.create`, `Idempotency-Key` → **201** on create, **200** on replay, with `ETag: "<version>"`).
  Body (strict): `{ customerName (1–120 trimmed), phone, altPhone?, email?, city?, state?, interestedIn?, message? (≤ 5,000), sourceId (active source of this business, else 422), force? }`.
  - Normalises `phone` / `altPhone` using the business's `defaultCountry`; unparseable numbers still save with `phone: { raw, e164: null, valid: false }`.
  - Phone (or `altPhone`) match against non-archived leads without `force: true` → **409 `DUPLICATE_LEAD`**: `{ error: { code, message, existing?, requestId } }`. `existing` (`{ id, leadNumber, displayNumber, customerName, status, assigneeName }`) is included **only** when the existing lead is in caller's scope; otherwise omitted (`"A lead with this number already exists. Ask your manager."`). `force: true` requires `lead.create_despite_duplicate` (salesperson → `403`).
  - Email-only non-archived match (case-insensitive) → **201** with `possibleDuplicate: true`.
  - Assignee on create: salesperson's lead is assigned to self (`tenant_users.id`); owner and manager leads start `assignee: null`.
- **`GET /api/v1/t/{tenantId}/leads/{id}`** (`lead.view` + scope policy; archived leads require `lead.restore`, else `404`). Returns **200** + `ETag: "<version>"` with the same `Lead` shape as `POST`:
  `{ id, leadNumber, displayNumber, customerName, phone: { raw, e164, valid }, altPhone: { raw, e164, valid } | null, email, city, state, interestedIn, message, source: { id, name, type }, status, assignee: { userId, name } | null, possibleDuplicate, duplicateOfLeadId, enquiryCount, lastEnquiryAt, nextFollowUpAt, createdAt, updatedAt, version, archivedAt }`. Note: `assignee.userId` is `tenant_users.id` (membership id).

### Follow-ups
| GET | `/t/{tenantId}/follow-ups` | scope | `view=today\|overdue\|upcoming\|completed\|calendar, from, to, assignee` |
| POST | `/t/{tenantId}/follow-ups` | `followup.create` | Idempotency-Key |
| PATCH | `/t/{tenantId}/follow-ups/{id}` | scope | note, type, reminder offset |
| POST | `/t/{tenantId}/follow-ups/{id}/reschedule` | scope | `{ scheduledAt, reason? }` → old one `rescheduled`, new one created, reminders moved |
| POST | `/t/{tenantId}/follow-ups/{id}/complete` | scope | `{ outcomeActivity?: {…} }` |
| POST | `/t/{tenantId}/follow-ups/{id}/cancel` | scope | `{ reason }` |

### Notifications
| GET | `/t/{tenantId}/notifications?unread=true` | member | |
| POST | `/t/{tenantId}/notifications/{id}/read` · `/read-all` | member | |

### Reports — all take `from, to, preset, assignee, source, status`, computed in the business's timezone
| GET | `/t/{tenantId}/reports/overview` | `report.view` | dashboard tiles |
| GET | `/t/{tenantId}/reports/me` | member | salesperson dashboard |
| GET | `/t/{tenantId}/reports/sources` · `/employees` · `/follow-ups` · `/calls` · `/recent-activity` | `report.view` | |

### Exports
| POST | `/t/{tenantId}/exports/leads` | `export.leads` (+ step-up > 1,000 rows) | lead filters; ≤ 5,000 → `200 text/csv` stream; more → `202 { exportId }` |
| GET | `/t/{tenantId}/exports/{id}` | requester | status + short-lived signed URL |

### Integrations
| GET | `/t/{tenantId}/integrations` | `integration.manage` | list + health |
| POST | `/t/{tenantId}/integrations` | `integration.manage` + step-up | `{ provider: "website"\|"google_ads"\|"zapier", name, sourceId, authMode }` → endpoint URL + secret, shown **once** |
| GET · PATCH | `/t/{tenantId}/integrations/{id}` | `integration.manage` | config, status, `secretLast4`; pause/resume, mapping |
| POST | `/t/{tenantId}/integrations/{id}/rotate-secret` | step-up | new secret shown once |
| POST | `/t/{tenantId}/integrations/{id}/test` | `integration.manage` | synthetic event through the pipeline, marked test |
| GET | `/t/{tenantId}/integrations/{id}/events` | `integration.manage` | recent events (masked, no payload) |
| POST | `/t/{tenantId}/integrations/{id}/events/{eventId}/retry` | `integration.manage` | failed/dead events |
| DELETE | `/t/{tenantId}/integrations/{id}` | step-up | disconnect; events kept |
| GET | `/t/{tenantId}/integrations/meta/connect` · `/integrations/meta/callback` | owner | V1.1 (Phase 10) |

### Billing
| GET | `/t/{tenantId}/billing` | `billing.manage` | plan, status, period, usage vs limits, payments |
| POST | `/t/{tenantId}/billing/checkout` | `billing.manage` | `{ planCode, cycle }` → Razorpay subscription id |
| POST | `/t/{tenantId}/billing/change-plan` · `/cancel` · `/resume` | `billing.manage` + step-up | |
| GET | `/t/{tenantId}/billing/invoices/{id}` | `billing.manage` | signed URL |

### Audit
| GET | `/t/{tenantId}/audit-logs` | `audit.view` | actor, action, entity, dates |

### Webhooks (no session — docs/04 §5)
| POST | `/hooks/website/{publicKey}` | HMAC signature or `X-Api-Key` |
| POST | `/hooks/google/{publicKey}` | `google_key` in body |
| GET · POST | `/hooks/meta` | verify token (GET) / `X-Hub-Signature-256` (POST) |
| POST | `/hooks/razorpay` | `X-Razorpay-Signature` |

Website payload (customer docs in `docs/integrations/website.md`, written in Phase 6):
```json
{ "name": "Asha Rao", "phone": "+91 98765 43210", "email": "asha@example.com",
  "message": "Need a quote", "source": "Landing page", "campaign": "Diwali-2026",
  "formId": "contact-v2", "utm": { "source": "google", "medium": "cpc", "campaign": "diwali" },
  "consent": true, "custom": { "budget": "50k" } }
```

### Platform (Click 72 staff, `admin.click72.com`, platform session)
Built in step 1.6 (D-030). Only the admin cookie counts here (`__Host-c72_admin_sid`; local: `c72_admin_sid`).

| Method | Path | Auth | Notes |
|---|---|---|---|
| POST | `/platform/auth/login` | public | `{ email, password }` → 200 `{ mfaRequired: true }` always + cookie (10 min); any failure → the same 401; limits and lock → 429 |
| POST | `/platform/auth/mfa` | platform-or-mfa-pending | `{ code }` → 204 + new cookie (up to 12 h); wrong or used → 422 `fields.code`, the 5th → 401; already passed → 409 |
| POST | `/platform/auth/logout` | platform-or-mfa-pending | 204, cookie cleared |
| GET | `/platform/me` | platform | `{ id, email, name, role }` |

Every response carries `X-Robots-Tag: noindex, nofollow`. With `PLATFORM_IP_ALLOWLIST` set, any other IP gets 404 on all of them.

Planned for later steps:
`GET /platform/tenants` · `GET /platform/tenants/{id}` (metadata + counts only) · `POST /platform/tenants/{id}/suspend|reactivate|close` · `GET/POST/PATCH /platform/plans` · `GET /platform/health` (queue depth, reminder lag, webhook failure rates, error rates) · `GET/POST /platform/support-grants` · `POST /platform/announcements` · `GET/PATCH /platform/feature-flags` · `GET /platform/audit-logs`.

### Health
`GET /health` (process up, no dependencies) · `GET /ready` (Postgres + Redis reachable, migrations applied) — no auth, only `ok`/`fail`.
