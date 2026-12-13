# 01 — Product Scope (Version 1)

Source of truth: *CLICK 72 CRM — Complete PRD/SRS/Developer Handover v1.0* (the "Blueprint").
Section numbers below (e.g. **BP §4 M7**) point back to it. If this file and the Blueprint disagree, raise it in `history.md` (Blueprint deviations) — do not silently pick one.

## 1. What we are building

A multi-business (multi-tenant) web SaaS that lets small and medium businesses:

1. **Capture** leads (manual, website webhook, Google Ads lead forms, Meta Lead Ads).
2. **Organise and assign** leads to salespeople.
3. **Record** call outcomes and conversation remarks (append-only history).
4. **Schedule** follow-ups and get **reliable server-side reminders** (1 hour before by default).
5. **Track** progress (New → Pending → Won / Lost) and team performance.

Positioning (BP §1.3): *a simple lead-management and follow-up CRM for businesses that generate enquiries but struggle to manage them.* Not an enterprise CRM, not a call centre.

Rollout (BP §24): internal first (Click 72's own leads and the internal workflows the Blueprint names) → selected clients → commercial subscriptions.

## 2. V1 mandatory features → where they live

| # | Feature (BP §2.1) | Module (API) | Spec doc |
|---|---|---|---|
| 1 | Registration & secure login | `auth` | 04-security §2, 05-api §4 |
| 2 | Business/workspace creation | `tenants` | 03-data-model §3 |
| 3 | Admin dashboard | `reports` | §6 below |
| 4 | Employee & salesperson management | `users`, `teams` | §4 below |
| 5 | Manual lead entry | `leads` | §5 below |
| 6 | Centralised lead database | `leads` | 03-data-model |
| 7 | Automatic lead capture | `integrations`, `webhooks` | 07-integrations |
| 8 | Assignment & reassignment | `assignments` | §5.5 |
| 9 | Lead details & full activity history | `activities` | §5.3 |
| 10 | Click-to-call | web only (`tel:`) | §5.4 |
| 11 | Manual call outcome selection | `activities` | §5.2 |
| 12 | Conversation remarks | `activities` | §5.3 |
| 13 | Follow-up scheduling | `follow-ups` | §5.6 |
| 14 | Automatic reminders | `reminders` (worker) | 06-background-jobs |
| 15 | Pending & overdue management | `follow-ups` | §5.6 |
| 16 | Won & lost management | `leads` | §5.1 |
| 17 | Search, filter, sort | `leads` | §5.7 |
| 18 | Duplicate detection | `duplicates` | §5.8 |
| 19 | Basic reports & analytics | `reports` | §6 |
| 20 | CSV/Excel export | `exports` | §5.9 |
| 21 | Role-based access control | `auth`, `permissions` | §3, 04-security §3 |
| 22 | Subscription & account management | `billing` | 13-billing |
| 23 | Backup & recovery | infra | 09-infra-deployment-ops §6 |
| 24 | Integration error monitoring | `integrations` | 07-integrations §6 |
| 25 | Responsive mobile-friendly UI | `frontend/` | 02-architecture §7 |

## 3. Explicitly OUT of V1 (BP §2.2)

AI calling agents · automatic call recording · speech-to-text · AI summaries · predictive lead scoring · advanced WhatsApp automation · bulk promotional messaging · complex multi-stage pipelines · IVR / call-centre · auto-dialling · native Android/iOS apps.

Rule: a PR that adds any of these is rejected unless `history.md` records Click 72's written approval.

## 4. Users, roles and permissions (BP §3)

### 4.1 Actors

| Actor | Lives in | Login at | Notes |
|---|---|---|---|
| **Super Admin** (Click 72 staff) | `platform_admins` table (separate from tenant users) | `admin.click72.com` | MFA mandatory. **No default access to tenant data** — only via a time-boxed, logged *support grant* (BP §3.1). |
| **Owner / Account Admin** | `tenant_users` role=`owner` | `app.click72.com` | Exactly ≥1 active owner per tenant (DB-enforced via trigger). MFA strongly recommended, enforceable per tenant. |
| **Manager** | role=`manager` | app | Scoped to the teams they manage. |
| **Salesperson** | role=`salesperson` | app | Scoped to leads assigned to them. |

A person may belong to more than one business (`tenant_users`), and picks the active business after login (top-bar *business selector*, BP §5.3). The active tenant lives **in the server-side session**, never in a header the browser can freely set.

### 4.2 Permission matrix (system roles, V1)

Legend: ✅ allowed · 🔸 within own scope · ❌ denied. "Scope": Owner = whole tenant; Manager = leads assigned to members of teams they manage + unassigned leads; Salesperson = leads assigned to them.

| Permission key | Owner | Manager | Salesperson |
|---|---|---|---|
| `dashboard.view_business` | ✅ | 🔸 team | ❌ (own dashboard only) |
| `lead.create` | ✅ | ✅ | ✅ (auto-assigned to self) |
| `lead.view` | ✅ | 🔸 | 🔸 |
| `lead.update_fields` | ✅ | 🔸 | 🔸 (not source/assignee) |
| `lead.update_status` | ✅ | 🔸 | 🔸 (New/Pending/Won/Lost; **reopen** Won/Lost ❌) |
| `lead.reopen` | ✅ | 🔸 | ❌ |
| `lead.assign` / `lead.reassign` / `lead.bulk_assign` | ✅ | 🔸 to own team members | ❌ |
| `lead.archive` / `lead.restore` | ✅ | ❌ | ❌ |
| `lead.create_despite_duplicate` | ✅ | ✅ | ❌ (must ask) |
| `activity.create` (call outcome, remark) | ✅ | 🔸 | 🔸 |
| `activity.delete` | ❌ nobody — append-only | ❌ | ❌ |
| `followup.create/update/complete/cancel` | ✅ | 🔸 | 🔸 own |
| `user.view` | ✅ | 🔸 team members | ❌ (self only) |
| `user.invite` / `user.deactivate` / `user.change_role` | ✅ | ❌ | ❌ |
| `team.manage` | ✅ | ❌ | ❌ |
| `report.view` | ✅ | 🔸 team | own summary only |
| `export.leads` | ✅ | 🔸 if `allow_manager_export` setting on | ❌ unless owner grants `export.leads` explicitly (BP §3.4) |
| `integration.manage` | ✅ | ❌ | ❌ |
| `settings.manage` (business profile, lost reasons, notification prefs) | ✅ | ❌ | ❌ |
| `billing.manage` | ✅ | ❌ | ❌ |
| `audit.view` | ✅ | 🔸 team lead activity | ❌ |

Implementation: permissions are string keys in `shared/permissions.ts`; system roles map to sets of keys; `roles.permissions` (jsonb) stores them so custom roles are possible later without schema change (BP §7.1 table 4). **Scope** (which records) is a separate check — see 04-security §3.

## 5. Functional requirements (by module)

### 5.1 Lead status (BP §4 M5) — kept separate from call outcome

| Status | Meaning | Entry rule |
|---|---|---|
| `new` | Never worked | Default on creation |
| `pending` | Being worked | Auto on the first activity or follow-up; or manual |
| `won` | Converted | Manual; stamps `won_at`, `won_by_user_id` (= assignee at that moment) |
| `lost` | Not converting | Manual; **`lost_reason_id` required**; stamps `lost_at` |

- Won/Lost → Pending (*reopen*) requires `lead.reopen`; writes an activity.
- Every status change writes a `lead_activities` row (`type=status_change`, from → to).
- Lost reasons: seeded defaults (Not interested, Budget issue, Purchased elsewhere, Invalid enquiry, Unreachable, Service unavailable, Duplicate, Other) per tenant; owner can add, rename and deactivate (never hard-delete — history references them). "Other" requires a free-text note.

### 5.2 Call outcomes (BP §4 M5)

`connected`, `not_answered`, `busy`, `switched_off`, `invalid_number`, `call_back_requested`, `not_interested`, `other` (note required).

Recording an outcome = one `lead_activities` row (`type=call`). The UI offers in the same sheet: remark + optional next follow-up + optional status change, all saved **in one transaction**. Quick shortcuts: `not_answered` → suggest follow-up tomorrow at the same time; `invalid_number` → flags `leads.phone_valid=false`.

### 5.3 Activity history (BP §4 M4 "Lead history")

Append-only timeline per lead. Activity types: `created`, `call`, `remark`, `status_change`, `assignment`, `followup_scheduled`, `followup_completed`, `followup_rescheduled`, `followup_cancelled`, `repeat_enquiry`, `field_update` (changed field names + old/new values for non-sensitive fields), `archived`, `restored`, `merged`.
- DB role used by the API has **no UPDATE/DELETE** on `lead_activities`.
- A wrong remark is fixed by adding a *correction* remark that references the original (`corrects_activity_id`), never by editing.

### 5.4 Click-to-call (BP §4 M6)

- `tel:` link next to every phone (and WhatsApp `https://wa.me/<E.164 digits>` link as a convenience, no automation).
- On tap, the web app stores `{leadId, startedAt}` in `sessionStorage`; when the tab regains focus (`visibilitychange`) it opens the **Log call** sheet pre-filled.
- We do **not** know call duration/connection — the UI must not imply we do. Telephony is V2.

### 5.5 Assignment (BP §4 M8)

- Assign / reassign one lead; bulk assign up to **200** leads per request (each checked individually).
- Optional auto-assignment for integration leads, per lead source: `none` (stays unassigned) | `round_robin` (active salespeople in a chosen team, fewest open leads first) | `fixed_user`.
- Every change writes `lead_assignments` (previous, new, by, reason, at) **and** an activity. Previous assignee's activities stay visible to owners/managers.
- Reassignment moves *open* follow-ups (scheduled/reminder_sent) to the new assignee and re-targets their pending reminders; completed ones keep their original owner.
- Deactivating a user: owner must choose a target user (or "unassigned") for that user's open leads and follow-ups in the same action.

### 5.6 Follow-ups (BP §4 M7)

Fields: lead, assignee, `scheduled_at` (date+time, entered in tenant timezone, stored UTC), reminder offset (default 60 min; options: none, 15, 30, 60, 120, 1 day), note, type (`call`, `meeting`, `whatsapp`, `email`, `other`).

Statuses: `scheduled` → `reminder_sent` → `completed`; or `cancelled`; or `rescheduled` (closed, linked to its replacement via `rescheduled_to_id`). **Overdue is derived** (`status IN (scheduled, reminder_sent) AND scheduled_at < now()`) — no job needs to flip it, so it can never be wrong after downtime. Exposed in the API as `is_overdue`.

Lists: *Today*, *Overdue*, *Upcoming*, *Completed*, calendar (week/month) view. Salesperson sees own; manager sees team; owner sees all.

Max one **open** follow-up per lead per assignee is *recommended* in UI (warn) but not enforced.

### 5.7 Search / filter / sort (BP §4 M11)

- Search: name (trigram, case-insensitive), phone (any format → normalised, also suffix match on last 10 digits), email (exact, case-insensitive), lead number.
- Filters: status, assignee (incl. "unassigned"), source, created date range, next follow-up date range, overdue only, won/lost date range, team.
- Sort: newest, oldest, next follow-up, recently updated, name A–Z.
- Cursor pagination; page size 25 (default) / 50 / 100 (max). Never load the whole table (BP §11).
- Saved views: V1.1.

### 5.8 Duplicates (BP §4 M10)

- Key: `(tenant_id, normalised_phone)` (E.164 via libphonenumber, tenant default country). Secondary signals: email (case-insensitive), provider lead id.
- **Integration lead with a matching phone** → no new lead. Insert a `lead_enquiries` row (source, campaign, form, message, raw ref) + `repeat_enquiry` activity, bump `enquiry_count`, `last_enquiry_at`; notify assignee (or owner if unassigned). If the existing lead was Lost/Won, owner setting decides: `reopen` (to pending) or `note_only` (default `note_only`).
- **Manual entry with matching phone** → API returns `409 DUPLICATE_LEAD` with the existing lead (only the fields the caller may see; if not in caller's scope, just "a lead with this number already exists — ask your manager"). Users with `lead.create_despite_duplicate` may resend with `force=true`; the new lead stores `duplicate_of_lead_id`.
- **Email-only match** → create lead, flag `possible_duplicate=true`, appears in a *Review duplicates* list for owners/managers (actions: *not a duplicate*, *merge into…*). Merge = V1 basic: moves activities/follow-ups/enquiries to the survivor, archives the other, writes `merged` activity. Nothing is deleted.

### 5.9 Export (BP §4 M11)

- CSV (UTF-8 with BOM so Excel opens it correctly). Exports the current filtered view (permission-scoped). Columns limited to the export allowlist (no internal ids, no integration metadata).
- ≤ 5,000 rows: streamed synchronously. > 5,000 (cap 50,000): background job → private object storage → signed URL valid 15 min → file deleted after 24 h.
- Formula-injection safe: cells starting with `= + - @ \t \r` are prefixed with `'`.
- Every export writes `audit_logs` (`export.leads`, filter, row count). Rate limit: 10 exports / user / hour.

### 5.10 Notifications

In-app bell (polling every 60 s, V1; SSE later) + email (where the user enabled it). Types: `followup_reminder`, `lead_assigned`, `repeat_enquiry`, `integration_failing`, `integration_disconnected`, `payment_failed`, `subscription_expiring`. Each user can toggle email per type; reminders default ON.

### 5.11 Business workspace & settings (BP §4 M2)

Name, logo (PNG/JPEG/WebP ≤ 1 MB, re-encoded server-side, private storage), business email, contact number, timezone (IANA, default `Asia/Kolkata`), default country for phone parsing (default `IN`), address (optional), lost reasons, lead sources, duplicate policy, reminder default, manager-export toggle, MFA-required toggle.

### 5.12 Onboarding flow (BP §4 M1)

Register (name, email, password, business name) → verify email (link, 24 h, single use) → workspace created with defaults (owner role, lead sources "Manual", "Website", lost reasons, timezone guess from browser, editable) → plan selection (*Trial* until billing is live) → dashboard with empty-state checklist (add a lead, invite a teammate, connect a source) → invite employees (email invite, 7-day single-use token, role pre-set).

## 6. Dashboards & reports (BP §4 M3, M12)

All figures are computed **in SQL from records**, within the selected date range **in the tenant's timezone**, scoped by permission. Definitions are fixed here; changing one is a documented decision.

| Metric | Definition |
|---|---|
| Total leads | Leads (not archived) with `created_at` in range |
| New / Pending / Won / Lost | Current status of leads created in range (cohort view). The "Activity view" toggle instead counts leads that **became** Won/Lost in range (`won_at`/`lost_at`). |
| Unassigned | Open leads (new/pending) with `assigned_user_id IS NULL` (point-in-time, ignores range) |
| Follow-ups due today | Open follow-ups with `scheduled_at` within today (tenant tz) |
| Overdue follow-ups | Open follow-ups with `scheduled_at < now()` |
| **Lead conversion rate** | `won ÷ eligible × 100`, cohort = leads created in range; **eligible** = all those leads **minus** Lost with reason *Duplicate* or *Invalid enquiry*. Shows "—" when eligible = 0. |
| Follow-up completion rate | Follow-ups **due** in range that are `completed` ÷ follow-ups due in range excluding `cancelled` |
| Connected call attempts | `call` activities in range with outcome `connected` |
| Call connection rate | connected ÷ all `call` activities in range (attempts, **not** leads — kept distinct from conversion per BP §4 M12) |
| Leads by source / by salesperson | Group by `source_id` / current `assigned_user_id` |
| Salesperson won | Credit to `won_by_user_id` (assignee at the moment of Won) — handles reassignment attribution |
| Salesperson activity | Count of activities by `actor_user_id` in range, by type |

Repeat enquiries never count as new leads. Archived leads are excluded everywhere except an explicit "include archived" toggle for owners.

Owner dashboard tiles: total, new, unassigned, assigned, pending, due today, overdue, won, lost, employees, conversion %, follow-up completion %, leads by source (bar), leads by salesperson (table), recent activity (last 20).
Salesperson dashboard: my leads, new assigned to me, calls due today, follow-ups due today, overdue, connected / not connected (range), won, lost, my recent activity.
Filters: Today, Yesterday, Last 7 days, Last 30 days, This month, Custom; employee; source; status.

## 7. Pages (BP §5.2)

**app.click72.com**: login · register · verify-email · forgot-password · reset-password · accept-invite · onboarding · dashboard · leads (list) · lead new · lead detail (timeline, follow-ups, enquiries, assignment history) · lead edit · follow-ups (today/overdue/upcoming/calendar) · duplicates review · employees · employee detail · teams · reports · integrations · integration detail (events log, health) · settings (business, sources, lost reasons, notifications, security) · notifications · billing · profile (password, MFA, sessions) · 403 / 404 / 500 / maintenance.

**admin.click72.com**: login (+MFA) · overview (tenants, MRR, usage) · tenants list · tenant detail (plan, status, usage counts, integration health — **no lead data**) · support grants (request/active/history) · plans · announcements · platform health (jobs, queues, error rates, webhook failure rates) · feature flags · platform audit log.

Navigation: sidebar *Dashboard, Leads, Follow-ups, Employees, Reports, Integrations, Settings*; top bar *search, notifications, profile, business selector*. Mobile: bottom nav (Dashboard, Leads, Follow-ups, More) — the salesperson's phone is the primary device.

Lead table columns: Lead #, Customer, Phone, Source, Assigned to, Status, Last activity, Next follow-up, Actions.

## 8. Non-functional summary

| Area | Target | Where |
|---|---|---|
| Capacity | 100 tenants × 10–20 users, 10k–50k leads initially; designed to 10× without rewrite | 08-capacity |
| Latency | p95 < 500 ms dashboard/list, p95 < 1 s lead create (excluding external calls) | 08-capacity |
| Reminder accuracy | ≥ 99% delivered within 2 min of `reminder_at`; 0 duplicates | 06-background-jobs |
| Availability | 99.5% monthly (internal phase); RPO ≤ 24 h (minutes once WAL archiving is added, Q-18), RTO ≤ 8 h | 09-infra-deployment-ops |
| Security | OWASP Top 10 / ASVS L2 baseline; external pentest before commercial launch | 04-security |
| Privacy | DPDP Act 2023 aligned | 12-privacy |
| Accessibility | WCAG 2.2 AA for core flows; keyboard navigable | 10-testing |
| Browsers | Last 2 versions of Chrome, Edge, Safari, Firefox; Android Chrome, iOS Safari; width ≥ 360 px | 02-architecture |
