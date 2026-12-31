# 04 — Security Design & Checkpoints

BP §8 is mandatory: *security is part of development, not something added after launch.* Baseline: **OWASP Top 10 (2021/2025)** and **OWASP ASVS 4.0 Level 2**. Every control below has an owner module and a test (10-testing). Section 10 is the gate checklist used before each release.

## 1. Threat model (what we defend against)

| # | Threat | Main controls |
|---|---|---|
| T1 | Business A reads/writes Business B's data (IDOR, missing filter, bug) | RLS + composite FKs + scope policies + isolation test suite (§3) |
| T2 | Salesperson reads leads not assigned to them / exports the whole DB | Record scope policies, export permission + limits + audit (§3, §6) |
| T3 | Account takeover (credential stuffing, brute force, session theft, phishing) | Argon2id, rate limits, lockout, HttpOnly cookies, MFA, session revocation (§2) |
| T4 | Ex-employee keeps access | Deactivation revokes all sessions immediately (§2.6) |
| T5 | Forged / replayed webhooks create junk leads or flood the DB | Signatures, timestamps, unique event ids, rate limits, payload validation (§5) |
| T6 | Integration tokens leaked (DB dump, logs, frontend) | App-level encryption, key separation, redaction, never sent to browser (§8) |
| T7 | Click 72 staff overreach into customer data | No default access; support grants, time-boxed, approved, audited (§4) |
| T8 | XSS / CSRF / injection | React escaping, CSP, SameSite + Origin check, parameterised queries, zod (§6) |
| T9 | Supply-chain (malicious/vulnerable npm package) | Lockfile, `bun audit`/OSV, Renovate, minimal deps, Bun's default of not running dependency install scripts (§9) |
| T10 | Payment status spoofing | Activate only from verified Razorpay webhook (13-billing) |
| T11 | Data loss (bad deploy, deletion, outage) | PITR + nightly encrypted dumps + restore drills; soft delete; append-only history (09-infra) |
| T12 | Developer credential compromise | Individual accounts, 2FA on GitHub/VPS provider/cloud, least privilege, no prod DB access by default (§9) |

## 2. Authentication (BP §8.1, M1)

### 2.1 Passwords
- Argon2id via `Bun.password` (memory ≥ 19 MiB, t=2). Rehash on login if parameters change.
- Policy: min 10 chars, max 128, no composition rules; reject the top 100k breached/common passwords (bundled list) and passwords containing the email local-part. (NIST 800-63B)
  - The list is `backend/src/data/common-passwords.txt`: SecLists' `xato-net-10-million-passwords-100000.txt` (MIT), kept to the entries of 10+ characters (shorter ones already fail the length rule), lowercased; compared case-insensitively; loaded once into a `Set` (D-027). Checked on register and reset; 422 with `fields.password`.
- Password change requires current password; revokes all other sessions; emails the user.

### 2.2 Sessions (opaque, server-side — D-008)
- 32 random bytes → base64url token in cookie; Postgres `sessions` stores only `HMAC-SHA256(SESSION_PEPPER, token)`, so a leaked sessions table can't be replayed. Stored in Postgres, not Redis, so a Redis restart logs no one out.
- Cookie `__Host-c72_sid`: `HttpOnly; Secure; SameSite=Lax; Path=/` (no Domain → host-only). Admin app: `__Host-c72_admin_sid`.
- Idle timeout 12 h (sliding, `last_seen_at` updated at most once per 5 min), absolute 7 days. Admin app: idle 30 min (written at most once per minute), absolute 12 h, and only 10 min until the code is entered (D-030).
- Session token rotated on login, the sign-in code (`/auth/mfa`), step-up, MFA turned on and password change (step 1.5: a new token on the same session row, so the sessions list keeps its id; the old token stops working at once, D-029). Switching business needs no new session — the business is in the URL (D-005). A login on a browser that still holds a live cookie revokes that session first (`revoke_reason = 'replaced_by_login'`).
- `requireAuth` (`middleware/session.ts`) answers 401 `UNAUTHENTICATED` for a missing, unknown, revoked or expired session, or a user whose status is not `active`. A user with MFA on whose session has no `mfa_verified_at` gets 401 `MFA_REQUIRED` everywhere except logout (so the code screen can offer Cancel) and `/auth/mfa`.
- Profile → *Active sessions* list with "sign out other devices".

### 2.3 Login protection (brute force & credential stuffing)
- Per account+IP: 5 failures / 15 min → 15-min cooldown for that pair (429 `RATE_LIMITED`).
- Per account (any IP): 10 failures / hour → account `locked_until` +1 h; email to the user with a reset link (step 1.3: a 30-min reset token is created in the lock transaction and the `locked` email is queued after commit; nothing for a user who is not active).
- Per IP: 30 login attempts / 15 min (all accounts) (429 `RATE_LIMITED`).
- Same generic error for wrong email, wrong password and an inactive account: 401 `UNAUTHENTICATED` *"Email or password is incorrect."* Constant-time path (verify against a fixed dummy argon2id hash when the user doesn't exist).
- A locked account answers 429 `ACCOUNT_LOCKED` with `Retry-After` **only after the right password**, so the lock can't be used to find out which emails exist. A wrong password on a locked account gets the generic 401.
- Every failure → `audit_logs` `auth.login_failed` (email hashed, IP, reason); a new lock → `auth.locked`.
- Optional: Cloudflare Turnstile shown after 3 failures from an IP.

**How it is built (step 1.1, D-024).** `modules/auth/login-limits.ts`, order per request:
1. Per-IP attempt counter (counts every attempt), then the account+IP failure counter is read. Over either → 429 before the password is checked.
2. User looked up; password verified (dummy hash when there is no user).
3. Failure → both Redis failure counters +1, `users.failed_login_count` +1, audit; on reaching 10 in the hour → `locked_until = now + 1 h`, `failed_login_count = 0`, `auth.locked`. A lock already in force is not extended.
4. Right password + `locked_until` in the future → 429 `ACCOUNT_LOCKED`.
5. Success → old session on this browser revoked, new session, `failed_login_count = 0`, `locked_until = NULL`, account+IP and account counters cleared, `auth.login` audit — one transaction.

Counters live in Redis and are keyed by hashes of the email (account) and IP, never the raw values; the account key is the email hash, so an unknown email behaves exactly like a real one. They run whatever `RATE_LIMIT_ENABLED` says. **Redis down:** each check fails open (1 s timeout, logged), and `failed_login_count ≥ 10` decides the lock instead. Because that count resets on success and on every lock, a few typos spread over months can't add up to a lock during an outage. `locked_until` is in Postgres, so a Redis restart never unlocks an account.

**Unverified email:** signing in is allowed; `GET /me` reports `emailVerified: false` and the app shows a banner. Step 1.3 kept this (D-027): register does not sign in, the person signs in afterwards, and nothing needs a verified email yet.

### 2.4 Password reset & email verification
- `POST /auth/forgot-password` always returns 202 with the same body (no account enumeration, BP M1).
- Token 32 random bytes, stored hashed, 30 min, single use, invalidates older tokens; reset revokes all sessions.
- Rate limit: 3 reset emails / email / hour; 10 / IP / hour.
- Registration with an existing email returns the same "check your inbox" response and emails the owner of that address instead.

**How it is built (step 1.3, D-027).** `modules/auth/account.service.ts`, `account-limits.ts`, `auth-email.queue.ts`, `auth-email.worker.ts`, `modules/email/`.
- **Same reply, same time.** Register, resend-verification and forgot-password answer 202 `{ "message": "Check your inbox to continue." }` whatever the email, and each waits until at least 600 ms (+0–100 ms jitter) has passed since it started, so the response time doesn't reveal whether an account exists. Register hashes the password before the lookup, so both branches also pay for Argon2.
- **Tokens:** 32 random bytes, only the peppered HMAC stored; verification 24 h, reset 30 min; single use (the `used_at` update re-checks state in its WHERE, so two clicks at once count once); a new token sets `used_at` on the user's older unused ones. A wrong, expired or used token, or one whose user is not `active`, gets the same 422 `VALIDATION_FAILED` "This link has expired or was already used." (`fields.token`).
- **Reset** sets the hash and `password_changed_at`, clears `locked_until` and `failed_login_count`, revokes every session (`password_reset`), audits, clears this IP's login failure counters, and queues "your password was changed". It never signs in. Forgot-password and resend issue nothing for a user who is not `active`.
- **Limits** (Redis, always on like login, fail open, keys hashed): register 5 / IP / h and 3 / email / h; resend-verification and forgot-password 10 / IP / h and 3 / email / h; verify-email and reset-password 30 / IP / h. 429 `RATE_LIMITED` + `Retry-After`.
- **Email** is only queued by requests, after commit; the worker sends it (docs/06 §2). Job data holds the raw token encrypted with `C72_DATA_KEY` (only the hash is in Postgres) and never an email address. Logs carry the template name and a hashed recipient only.
- **Audit:** `auth.register` + `tenant.created` (in the new business), `auth.register_existing` (email hash), `auth.email_verified`, `auth.verification_resent`, `auth.password_reset_requested`, `auth.password_reset` (sessions revoked count). No token, link or address in any row.

### 2.5 MFA (BP §3.1, §8.1)
- TOTP (RFC 6238, SHA-1, 30 s, 6 digits, ±1 step, constant-time compare), secret encrypted at rest; 10 recovery codes (50 random bits each), stored as peppered HMAC-SHA256 like session tokens (not Argon2: they are random, not passwords, D-029), single use. A code for a time step at or before `users.mfa_last_step` is refused (replay).
- Setup needs the current password; the secret is *pending* (`mfa_secret` set, `mfa_enabled_at` NULL) until a code proves it. Turning it on ends every other session and emails the user; turning it off needs step-up and emails the user.
- Wrong codes (sign-in or step-up) count toward the §2.3 account limits and lock; 5 on one session end it (`sessions.mfa_failed_count`). For a user with MFA on, a right password alone does not reset the counters; a right code does.
- **Mandatory** for platform admins. Owners: optional by default, tenant setting `mfaRequired` forces all members: `requireTenant` answers 403 `MFA_SETUP_REQUIRED` to a member without MFA. The member turning it on must have MFA themselves (422), and MFA can't be turned off while a business the user is active in requires it (409).
- **Step-up** (`access.permission(key, { stepUp: true })` / `access.session({ stepUp: true })`, marker suffix `+step-up`): a proof via `POST /me/step-up` (code or recovery code with MFA, password without) within the last 5 minutes (`sessions.step_up_at`), else 401 `MFA_REQUIRED` with `fields.stepUp`. Built in step 1.5 for: member role change, member deactivate, MFA disable, new recovery codes. Still to add with their features: export > 1,000 rows, integration connect/disconnect, billing changes, owner transfer. Password change asks for the current password instead.

### 2.6 Deactivation & revocation (BP §8.7)
- Deactivate member → in one transaction: `tenant_users.status='deactivated'`, remove them from every team, switch fixed-user lead sources that point at them to `none`, cancel their pending reminders and hand over open leads/follow-ups (01-scope §5.5; until Phase 3 builds the handover, a member with open leads or follow-ups can't be deactivated: 409), audit. Sessions are **not** revoked: they carry no active business, so `requireTenant` refuses this business on the next request while the person's other businesses keep working (D-028).
- Platform suspension of a tenant → every request for that tenant returns `403 TENANT_SUSPENDED` (checked by `requireTenant` on every request — no caching longer than 30 s).
- Auth caching: guard may cache session lookup ≤ 30 s **in-process** keyed by token hash; any revoke publishes `NOTIFY session_revoked` to drop caches instantly. **Not built yet** (D-024): every request reads Postgres until measurements show the need.

## 3. Authorisation (BP §3.5, §8.2)

Every protected operation answers BP's five questions, in this order, **server-side**:

| # | Question | Where |
|---|---|---|
| 1 | Authenticated? | `session` middleware |
| 2 | Account active? | `session` (user status) + `requireTenant` (membership status, tenant status) |
| 3 | Belongs to this business? | `requireTenant` — the `{tenantId}` in the URL must match an **active membership** of the logged-in user (D-005); otherwise 404. A tenant id in a body or query is ignored. |
| 4 | Has the permission? | `requirePermission('<key>')` on the route (deny by default: a route without it or `public()` fails the route-audit test) |
| 5 | May access this record? | `<Module>Policy` in the service (`scope()` for lists, `assertCan()` for single records) + RLS underneath |

Rules:
- **Deny by default.** A route registered without `requirePermission(...)` or an explicit `public()` marker fails the route-audit test (`backend/tests/route-audit.test.ts`). Routes spread a marker from `middleware/access.ts` into `createRoute`: `access.public()`, `access.session()`, `access.sessionOrMfaPending()`, and for business routes `access.member()` (any active member) or `access.permission(key)` (member whose role has `key`). Routes under `/api/v1/t/{tenantId}` must use `member`/`permission`, and no other route may (D-026). Staff routes under `/api/v1/platform/` must use `access.platform()` or `access.platformOrMfaPending()` (login: `public`), and no other route may (D-030). The marker is written into the OpenAPI document as `x-c72-access` and carries the middleware that enforces it. The test fails for any OpenAPI operation without a known marker, and for any route in `app.routes` that is not in the OpenAPI document (only `GET /openapi` is allowed). A second test calls every non-public route without a cookie and expects 401.
- Out-of-scope / cross-tenant ids → **404**, not 403.
- **Business status, checked by `requireTenant` on every request (D-026):**

  | Situation | Answer |
  |---|---|
  | `{tenantId}` not a UUID, no membership, membership not `active`, business missing or `closed` | 404 `NOT_FOUND` (same body for all) |
  | Business `suspended` (caller is a member) | 403 `TENANT_SUSPENDED`, reads and writes |
  | Business `read_only` | GET/HEAD/OPTIONS pass; any other method 403 `TENANT_READ_ONLY` |
  | Business `trial`, `active`, `past_due` | allowed |
  | Member whose role lacks the route's permission | 403 `FORBIDDEN` |
- Bulk operations check **each** id; the response reports per-id results.
- Never authorise on data the client sent (role, tenant id, owner id) — always re-read from the DB.
- Hiding a button is UX, not security (BP §3.5, §5.3).

### 3.1 Scope rules (record level)
| Role | Leads | Follow-ups | Activities | Reports |
|---|---|---|---|---|
| Owner | all tenant | all | all | all |
| Manager | `assigned_user_id ∈ members(managed teams)` ∪ `assigned_user_id IS NULL` | assignee ∈ members(managed teams) | of visible leads | team |
| Salesperson | `assigned_user_id = me` | `assigned_user_id = me` | of visible leads | own |

**Members** (`members.policy.ts`, step 1.4, D-028): owner → every member; manager → members of teams where they are `is_manager`, plus themselves; salesperson → only themselves (and no `user.view`, so 403 on the routes). Out of scope → 404. Team names and sizes are visible to every member.

**Leads** (`leads.policy.ts`, step 2.1, D-032): owner → all leads (including archived leads when the caller holds `lead.restore`); manager → leads assigned to members of teams where they are `is_manager`, plus unassigned leads; salesperson → only leads assigned to them (`tenant_users.id`). Archived leads are hidden from `GET /leads/{id}` unless the caller has `lead.restore` (owner). Out-of-scope or hidden leads answer `404`. On manual create, `409 DUPLICATE_LEAD` includes `error.existing` summary fields **only** when the existing lead passes `scopeWhere(ctx)`; otherwise `existing` is omitted cleanly and only `"A lead with this number already exists. Ask your manager."` is returned.

Implemented once in `LeadPolicy.scopeWhere(ctx)` and reused by list, search, export, reports, notifications, and any future AI feature.

### 3.2 Tenant-isolation test suite (runs on every PR)
Seeds tenants A and B with users of every role, then for **every route in the OpenAPI spec** (generated list, so new routes are covered automatically): call as A-owner with B's resource ids → expect 404/403 and no B data in body. Also: salesperson-A1 vs salesperson-A2's lead; manager outside their team; deactivated user's old cookie; suspended tenant. Failing = merge blocked.

Built in step 1.2 as `backend/tests/tenant-isolation.test.ts` (D-026): fixtures are Demo Business and Second Business from the seed. A table maps each record param (`"<segment>/{param}"`, e.g. `lost-reasons/{id}`) to a query for a real id in a given business; **a param without a fixture fails the suite**. Likewise every POST/PUT/PATCH route with a record param needs a valid body in `SAMPLE_BODIES` (step 1.4): the cross-business calls send it, and a 422 there fails the suite, because it means body validation answered before the record check. For every route: Second's owner with Demo's tenant id → 404; Second's tenant id with Demo's record ids → 404; the body must hold no Demo id or name. A permission matrix calls every route as each system role (`SYSTEM_ROLE_PERMISSIONS`): a role without the key gets 403, one with it gets past the checks. Deactivated member, suspended and read-only businesses are in `tenant-access.test.ts`. The lead scope cases (salesperson vs salesperson, manager outside their team) arrive with the leads routes.

## 4. Super Admin & support access (BP §3.1)

- Platform admins are a **separate identity table and app** (`admin.click72.com`); a tenant session can never become a platform session.
- Default platform view: tenant metadata and **aggregate counts** only (leads count, users count, integration health, subscription). No names/phones/messages.
- Support access flow: admin requests grant (reason, scope, ≤ 24 h) → tenant owner approves in-app (or, for incidents, a `superadmin` self-approves with mandatory reason and the owner is notified immediately) → while active, admin can open the tenant read-only (or read-write if scoped) → every request audited in tenant `audit_logs` (`actor_type='platform_support'`) and `platform_audit_logs` → auto-expiry.
- Tenant owners can see all support access to their account in *Settings → Security*.
- Admin app hardening: MFA mandatory, short sessions, optional IP allow-list, `X-Robots-Tag: noindex`, separate cookie, separate rate limits, no self-registration (admins created by CLI with two-person rule).

**How sign-in is built (step 1.6, D-030).** `modules/platform-auth/`, all in `db.asPlatform`.
- **Two steps, always.** Password → a session that only opens the code step and logout, for 10 minutes. Code (±1 step, replay refused by `platform_admins.mfa_last_step`) → new token on the same row, 30 min idle, 12 h from login.
- **Limits** are the §2.3 numbers with their own Redis keys (`rl:platform-login:`); the account lock is 15 minutes and sends no email. Only a right code clears the counters. The hourly failure count outlives the lock, so until that hour ends one more failure locks again.
- **5 wrong codes** end the session. The try is counted before its result is used, so parallel guesses don't get extra tries.
- **No recovery codes.** Someone who loses their phone is reset by another super admin on the command line (command not built yet).
- **Separation.** Staff routes read only the admin cookie and `platform_sessions`; customer routes only theirs. The route audit requires a platform marker on every `/api/v1/platform/*` route except login, and allows it nowhere else.
- **IP list.** With `PLATFORM_IP_ALLOWLIST` (IPs/CIDRs) set, other addresses get 404 on every staff route. Behind Caddy it needs `TRUST_PROXY_HOPS=1`.
- **Origin.** `APP_ORIGINS` must include the admin app's origin, or the CSRF check refuses every staff login with 403.
- **Audit** (`platform_audit_logs`): `platform_auth.login` · `.login_failed` · `.mfa_verified` · `.mfa_failed` · `.locked` · `.logout`; failures carry the email's hash and a reason.

## 5. Webhooks & integrations (BP §8.4, §8.5, M9)

| Check | Website / Zapier | Google Ads lead form | Meta Lead Ads | Razorpay |
|---|---|---|---|---|
| Endpoint | `/hooks/website/{public_key}` | `/hooks/google/{public_key}` | `/hooks/meta` (app-level) | `/hooks/razorpay` |
| Authenticity | **HMAC-SHA256** `X-C72-Signature: t=<unix>,v1=<hex>` over `t + "." + rawBody` (preferred) **or** `X-Api-Key` header (for no-code tools that can't sign) | `google_key` field in body == stored secret (constant-time) | `X-Hub-Signature-256` with app secret over raw body | `X-Razorpay-Signature` HMAC with webhook secret |
| Replay | `t` within ±5 min + event id unique | lead_id unique | leadgen_id unique | event id unique |
| Idempotency | `Idempotency-Key` header or sha256(body) per integration per 24 h | `UNIQUE(provider, integration_id, external_event_id)` | same | same |
| Validation | zod: name 1–120, phone required, email format, lengths, unknown fields dropped (or mapped to `custom` per config) | | | |
| Rate limit | 120 req/min per integration, 600/min per IP | | | |
| Body limit | 64 KB | 64 KB | 256 KB | 256 KB |
| Response | `202` fast (store event → enqueue) | `200` | `200` within 5 s | `200` |

- Raw body is captured before JSON parsing for signature checks.
- Invalid signature → `401`, event stored with `signature_valid=false` and **no payload** (prevents storage abuse), counted for alerting.
- Never trust webhook data: re-validate, normalise phone, enforce lengths, strip HTML.
- Meta: we receive only `leadgen_id`; the worker fetches the lead with the page token from Graph API → token never leaves the backend.
- Tokens & secrets: encrypted with the integration key (§8), decrypted only inside the worker/integration service, never logged, never returned by any API (API returns `has_secret: true`, `secret_last4`). "Rotate key" action available.
- SSRF: the system **never fetches a user-supplied URL** in V1. Outbound calls go only to an allow-list of hosts (`graph.facebook.com`, email provider, Razorpay, storage) via a wrapped `fetch` with 10 s timeout and `res.ok` check.

## 6. Web & API hardening (BP §8.3, §8.4)

| Risk | Control |
|---|---|
| SQL injection | Prisma parameterised queries; `$queryRaw` only with tagged templates (lint bans `$queryRawUnsafe` / `$executeRawUnsafe`); no string-built `ORDER BY` (sort keys mapped from an allow-list) |
| XSS | React auto-escaping; lint bans `dangerouslySetInnerHTML`; user text rendered as text (line breaks via CSS `white-space: pre-wrap`); CSP `default-src 'self'; script-src 'self' 'nonce-…' 'strict-dynamic'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'` |
| CSRF | `SameSite=Lax` cookies + same-origin through Caddy + **Origin check** on every non-GET + required custom header `X-C72-Client: 1` (a cross-site form can't set it) |
| Clickjacking | `frame-ancestors 'none'`, `X-Frame-Options: DENY` |
| Transport | HTTPS only, HSTS `max-age=63072000; includeSubDomains; preload` (after verifying all subdomains are HTTPS), TLS 1.2+ |
| Headers | `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Cross-Origin-Opener-Policy: same-origin` |
| Mass assignment | zod `.strict()` schemas; DTO → explicit field mapping; `tenant_id`, `assigned_user_id`, `status` never taken from generic update bodies |
| Request size | JSON 100 KB default; webhooks per §5; uploads 1 MB |
| Rate limits | auth §2.3; authenticated API 300 req/min/user, 1,000/min/tenant; search 60/min/user; export 10/h/user; invites 50/day/tenant |
| Errors | Error envelope `{ error: { code, message, fields?, requestId } }` (D-007); no stack traces, SQL, or internal ids in prod |
| File upload (logo) | Allow-list PNG/JPEG/WebP by **magic bytes**, ≤ 1 MB, ≤ 2000×2000, re-encode with `sharp` (strips metadata/payloads), random object key, private bucket, served via short-lived signed URL. SVG not accepted. |
| CSV export injection | Prefix `'` on cells starting `= + - @ \t \r` |
| Open redirect | `?next=` only accepts relative paths matching an allow-list |
| Enumeration | Generic responses on register/forgot; uniform timing; 404 for out-of-scope |
| CORS | Closed on the API; the apps reach it same-origin through Caddy |
| API versioning | `/api/v1`; breaking changes → `/v2` |
| Idempotency | `Idempotency-Key` honoured on POST lead/activity/follow-up/assign/export (24 h) |

## 7. Rate limiting implementation
- Small in-repo Hono middleware: Redis fixed-window counter (one Lua script: `INCR`, `EXPIRE` on first hit, return count + TTL), shared by all API instances; sets `ratelimit-*` headers. **Fails open** if Redis is unreachable (logged), so a cache outage can't take the CRM down — login brute-force protection still holds because lockout counters live in Postgres (D-010).
- Keys: IP (from trusted proxy header — configure `trust proxy` for exactly the platform's proxy hop count), user id, tenant id, integration id.
- `429` with `Retry-After`.

## 8. Data protection (BP §8.6)

- **In transit:** TLS everywhere, including API ↔ DB (`sslmode=verify-full` where supported) and worker ↔ providers.
- **At rest:** provider disk encryption (DB, backups, bucket). **Application-level AES-256-GCM** (envelope pattern) for: integration credentials/secrets, MFA secrets, `webhook_events.payload`. Key: `C72_DATA_KEY_V{n}` (32 bytes, base64) in the secret manager; ciphertext stores key version → rotation by re-encrypt job. Backups encrypted with a **different** key held by Click 72 owner.
- **Minimisation:** we collect only BP M4 fields; no Aadhaar/PAN/payment data.
- **Masking:** platform admin UI shows no lead PII; phones in logs are masked (`+91******3210`); emails hashed in audit logs for failed logins.
- **Logging redaction (pino `redact`):** `password`, `token`, `authorization`, `cookie`, `set-cookie`, `secret`, `apiKey`, `x-api-key`, `*.phone*`, `*.email`, `payload`, `mfa*`, `google_key`, `access_token`. Sentry `beforeSend` scrubs the same + request bodies off by default.
- **Network:** DB reachable only from the private network (Docker internal network; no host ports for Postgres/Redis); no public DB endpoint in production; staging DB separate credentials and host.
- **Environments:** production data never copied to staging/dev. If a bug needs prod data, reproduce with synthetic data; break-glass read uses masked views (`c72_readonly_ops`) and is audited.

## 9. Engineering & supply-chain security (BP §19, §20)

- GitHub org **owned by Click 72**; both developers use individual accounts with 2FA; branch protection on `main` (PR + 1 approving review from the other dev + green CI + linear history; no force-push; admins included).
- Secrets: never in code (`gitleaks` pre-commit + CI); `.env*` git-ignored; `.env.example` with placeholders only (BP §20 deliverable).
- CI security jobs: `bun audit`, OSV-Scanner, GitHub CodeQL (JS/TS), Semgrep (OWASP + custom rules: raw SQL, `dangerouslySetInnerHTML`, routes without `requirePermission`), gitleaks, license check (no GPL/AGPL in shipped code without approval), Dependabot/Renovate weekly with grouped minor updates.
- Bun does not run dependency lifecycle scripts unless listed in `trustedDependencies`; keep that list short and reviewed.
- Production access: SSH keys for the Click 72 owner + one on-call dev only; deploys through `deploy.sh`; no direct DB console by default (break-glass, logged).
- Docker/base images (if used): pinned digests, non-root user.

## 10. Security checkpoints (gates)

| Gate | When | Must pass |
|---|---|---|
| **G0 — Design** | Before coding a module | Data touched + PII listed; permission keys + scope rules defined in 01-scope; threats noted; reviewed by the other dev |
| **G1 — Every PR** | PR template checklist (`.github/pull_request_template.md`) | Permission decorator on new routes · scope policy used · zod `.strict()` · no secrets/PII in logs · audit entry for sensitive actions · isolation suite green · tests added · docs updated |
| **G2 — Every sprint end** | Weekly | Dependency scan clean of high/critical · OWASP ZAP baseline scan against staging · review of `audit_logs` anomalies · Sentry new-issue triage |
| **G3 — Before internal launch** | During Phase 8, before go-live (backendPlan §8) | Full docs/10 §3 security checklist pass · role-by-role manual test (owner/manager/salesperson/super admin) · backup **restore drill done** · monitoring/alerts live · secrets rotated from dev values · ASVS L2 self-assessment sheet complete |
| **G4 — Before commercial launch** | Before first paying external customer | **Independent penetration test** (BP §8.9) with all critical/high fixed and retested · privacy policy, terms, DPA live (12-privacy) · incident response runbook rehearsed · billing webhooks verified in live mode |
| **G5 — Ongoing** | Monthly / quarterly | Monthly: dependency updates, access review (who has prod), restore drill (quarterly minimum) · Quarterly: key rotation review, ZAP full scan, review of support grants |

## 11. Audit logging (BP §8.8)

Events (all with actor, tenant, IP, request id, safe metadata):
`auth.login` (every successful sign-in, tenant NULL) · `auth.logout` · `auth.login_failed` (email hashed) · `auth.locked` · `auth.password_changed` · `auth.password_reset_requested/completed` · `auth.mfa_enabled/disabled` · `session.revoked` · `invitation.created/resent/revoked/accepted` · `member.joined` · `member.role_changed` · `member.teams_changed` · `member.deactivated/reactivated` · `team.created/renamed/members_replaced` · `lead.created` · `lead.updated` (field names only) · `lead.status_changed` · `lead.assigned/reassigned/bulk_assigned` · `lead.archived/restored/merged` · `lead.duplicate_forced` · `export.leads` · `integration.connected/disconnected/key_rotated/paused` · `tenant.updated` (field names only) · `lost_reason.created/updated` · `lead_source.created/updated` · `subscription.*` · `support.grant_requested/approved/used/expired` · `platform.*`.

Append-only at DB level (§4 of 03-data-model). Owners can view and filter the tenant audit log; nobody can edit or delete it.

## 12. Incident response (summary — runbook in `infra/runbooks/incident.md`)

1. Detect (Sentry alert, uptime, anomaly in failed logins / webhook rejects, customer report).
2. Triage severity (S1 data exposure / S2 outage / S3 degraded).
3. Contain: revoke sessions / rotate keys / disable integration / put tenant read-only / maintenance mode flag.
4. Preserve evidence (logs, audit rows, DB snapshot).
5. Fix, deploy, verify.
6. Notify: Click 72 owner immediately; affected businesses and, where DPDP requires, the Data Protection Board and data principals within the legally required timelines (12-privacy §5).
7. Post-incident review within 5 working days; record in `docs/incidents/`.
