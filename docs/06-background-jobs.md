# 06 — Background Jobs, Reminders & Notifications

BP §10: *the reminder system must be independent of the frontend.* BP §4 M7: *this is a core feature and must work reliably.*

## 1. Engine
- **BullMQ on Redis 7**, consumed by `backend/src/worker.ts` — a separate process from the API, same image (D-003, D-015).
- Redis runs with `--appendonly yes` and `--maxmemory-policy noeviction` (BullMQ must never have jobs evicted).
- **Postgres is the source of truth; Redis is a delivery mechanism** (D-006):
  1. The request commits its rows (reminder, webhook event, export, delivery…) in one transaction.
  2. After commit, `queueWithin(name, ids, () => queue.add(…, { jobId }))` adds the job with a **2 s cap**; it never throws and never fails the user's request.
  3. Job ids are deterministic (e.g. `webhook-<eventId>`, `reminder-<reminderId>`), so adding twice is a no-op (BullMQ rejects `:` in custom ids — use `-`).
  4. A **reconciler** (repeatable, every minute) finds rows still pending past their time and re-adds their jobs. So a Redis outage, a lost job or a crashed enqueue only delays work, never loses it.
- Handlers are idempotent: they re-read the row at the start, act only if the row is still in the expected state, and update it in a transaction.
- Graceful shutdown: on SIGTERM, `worker.close()` waits for in-flight jobs (30 s), then Prisma and Redis disconnect.

## 2. Queues
| Queue | Added by | Concurrency | Retries (backoff) | Job id |
|---|---|---|---|---|
| `reminders` — `dispatch` | repeatable job every minute | 1 | next tick | fixed scheduler id |
| `notifications` — `email` | dispatcher, events | 10 | 1 m, 5 m, 15 m → row `failed` (BP §10) | `email-<reminderId or notificationId>` |
| `webhooks` — `process` | hook route after commit; reconciler | 10 | 30 s, 2 m, 10 m, 1 h, 6 h → `dead` | `webhook-<eventId>` |
| `integrations` — `meta-fetch` | webhooks worker | 5 | 1 m, 5 m, 30 m, 2 h → `dead` + alert | `meta-<leadgenId>` |
| `integrations` — `health` | repeatable every 15 min | 1 | — | fixed |
| `exports` — `generate` | export route | 2 | 1 m, 5 m | `export-<exportId>` |
| `billing` — `event` | Razorpay hook | 2 | 1 m, 5 m, 30 m, 2 h | `rzp-<eventId>` |
| `auth-email` — verify / reset / locked / signup_exists / password_changed / invite | auth routes, login lock, invitation routes | 5 | 30 s, 2 m, 10 m → failed | `auth-<tokenId>`, `auth-<tokenId>-changed`, `auth-<noticeId>`, `invite-<invitationId>` |
| `maintenance` — `reconcile` | repeatable every minute | 1 | — | fixed |
| `maintenance` — `retention`, `session-cleanup` | repeatable daily 02:30 IST / hourly | 1 | next run | fixed |
| `digest` — `daily` (optional per business) | repeatable 08:00 in each tenant's tz (scheduler job fans out) | 2 | 15 m | `digest-<tenantId>-<date>` |

Failed/dead counts and oldest-waiting age per queue are shown on the platform health page and alerted (§6).

### 2.1 `auth-email` (step 1.3, D-027)
- **Kinds.** `verify` (email_verifications row), `reset` and `locked` (password_resets row), `password_changed` (the used reset row, job id `auth-<tokenId>-changed`), `signup_exists` (user id + a fresh notice id; links to the forgot-password page, no token), `invite` (step 1.4, D-028: tenant id + invitation id + encrypted token; the worker reads the invitation, business, role and inviter through `db.asWorker(tenantId)` and sends only while the invitation is open, unexpired and `sent_at IS NULL`; the address comes from the invitation row).
- **Data.** Token kinds carry the raw link token encrypted with `encryptSecret` (only its hash is in Postgres, so the worker couldn't build the link otherwise). No email address: the worker reads it from `users`. Jobs are removed on completion; failed ones after a day.
- **Idempotent.** The worker re-reads the row in `db.asWorkerGlobal` and sends a token email only while it is unused, unexpired, not yet sent (`sent_at IS NULL`) and its user is `active` (verify: also not yet verified). `sent_at` is set after the provider accepted it, so a failed send is retried and a re-run sends nothing. `password_changed` and `signup_exists` have no `sent_at`; the job id and the provider idempotency key stop repeats.
- **Providers.** `EMAIL_PROVIDER=mailpit` (local: `POST {MAILPIT_URL}/api/v1/send`, UI at http://localhost:8025) or `resend` (production: `https://api.resend.com/emails`, `Idempotency-Key` = job id). Both use `fetch` with a 10 s timeout and check `res.ok`; production refuses to start with anything but `resend` + `EMAIL_API_KEY`.
- **No reconciler.** A job lost to a Redis outage is recovered by the person asking again (resend / forgot password); the login lock email is best effort.

## 3. Reminder engine

### 3.1 Data
`follow_ups` is what the user sees; `reminders` holds one row per planned delivery (`in_app`, and `email` if the user has email reminders on). Both are written **in the same transaction** as the follow-up.
- `reminders.dueAt = followUp.scheduledAt − reminderOffsetMin` (default 60 → BP "one hour before").
- If `dueAt` is already past when created (follow-up < 60 min away) → `dueAt = now()`.
- `dedupeKey = fu-<followUpId>-v<version>-<channel>` (UNIQUE); `version` increments on every reschedule/reassign.

### 3.2 Dispatch (repeatable job, every minute)
Reminders are **claimed from Postgres**, not stored as delayed BullMQ jobs — rescheduling and cancelling then need no job surgery, and a Redis loss can't drop them.
```sql
-- as the worker role; safe with several workers at once
WITH due AS (
  SELECT id FROM reminders
  WHERE status = 'pending' AND coalesce(next_attempt_at, due_at) <= now()
  ORDER BY due_at
  FOR UPDATE SKIP LOCKED
  LIMIT 500
)
UPDATE reminders r SET status = 'sending', attempts = attempts + 1, claimed_at = now()
FROM due WHERE r.id = due.id
RETURNING r.*;
```
For each claimed reminder (tenant context set per row):
1. Re-read the follow-up and lead. Follow-up no longer `scheduled` → reminder `cancelled`. Recipient deactivated → re-target to the lead's current assignee, or the owner.
2. **Lateness:** if `now − dueAt > 30 min` and the follow-up time has passed → mark `late` and send "overdue" wording instead of "in 1 hour" (BP §10: a late reminder isn't an on-time success).
3. Deliver: `in_app` → insert `notifications` (UNIQUE `dedupeKey`; conflict = already delivered). `email` → add `notifications:email` job with `jobId = email-<reminderId>`; the email provider call carries an idempotency key where supported.
4. Mark reminder `sent`; follow-up → `reminder_sent` (only if still `scheduled`).
5. Error → back to `pending` with `nextAttemptAt` = +1 / +5 / +15 min; after 3 attempts → `failed` with `lastError`; alert if failure rate > 2% over 15 min.

Stuck claims (`sending` with `claimedAt` older than 5 min — worker died mid-send) are reset to `pending` by the next tick. Delivery is deduped, so a reset can't double-send.

### 3.3 Required cases (BP M7)
| Case | Behaviour |
|---|---|
| 1. Future follow-up | reminders `pending` |
| 2. Rescheduled | old follow-up `rescheduled`, its pending reminders `cancelled`; new follow-up + reminders (version+1) — one transaction |
| 3. Cancelled | follow-up `cancelled`; pending reminders `cancelled` |
| 4. Completed | follow-up `completed`; pending reminders `cancelled` |
| 5. Overdue | derived `isOverdue` (D-013); shows in Overdue lists; optional daily digest |
| 6. Employee deactivated | handover in the deactivation transaction moves open follow-ups; reminders re-targeted (cancel + recreate) |
| 7. Lead reassigned | same re-targeting |
| 8. Duplicate reminders | impossible: UNIQUE `dedupeKey`, UNIQUE notification `dedupeKey`, deterministic email job id |
| 9. Server unavailable | rows stay `pending` in Postgres; next tick after restart sends them (late rule applies) |
| 10. Email failure | retries 1/5/15 min → `failed`; in-app copy still delivered; visible in platform health |

### 3.4 Timezones
- Users pick a date/time in the business's timezone; the API accepts UTC `scheduledAt`, or `{ local: "2026-12-05T16:00", tz: "Asia/Kolkata" }` and converts it.
- DST zones: a local time that doesn't exist is rejected with a clear message; an ambiguous one takes the earlier instant. Tested (BP §16.4).
- Changing a business's timezone doesn't move existing follow-ups (they're absolute instants); the UI says so.

## 4. Webhook pipeline (BP M9)
```
API (hooks route)
 1. integration by publicKey → else 404 (no detail)
 2. verify signature/key on the raw body (constant time) → else 401; store event with signatureValid=false, no payload
 3. size + rate limits
 4. INSERT webhook_events … ON CONFLICT (provider, integration_id, external_event_id) DO NOTHING
      conflict → duplicate delivery → 200/202, stop
 5. commit → queueWithin(webhooks.add('process', { eventId }, { jobId: 'webhook-<eventId>' })) → 202
Worker webhooks:process
 6. lock the event row; status processed/duplicate → stop
 7. validate (zod), normalise phone, map fields
 8. withTenant: duplicate check by normalisedPhone
      found → lead_enquiries row + repeat_enquiry activity + notify (event processed, leadId = existing)
      new   → counter + lead + enquiry + created activity + auto-assign + notify
 9. integration lastSuccessAt, consecutiveFailures = 0
10. failure → retry with backoff; permanent validation failure → 'rejected' (no retry);
    after last retry → 'dead', consecutiveFailures++ → at ≥ 5 integration 'error' → owner notified (max once per 6 h)
Reconciler: events still 'received' after 2 min → re-add job (same jobId)
```
Manual entry never depends on this pipeline (BP §25).

## 5. Notification rules
- Dedupe by `dedupeKey`; collapse bursts ("50 leads assigned to you" as one notification).
- Respect each user's email preferences; cap reminder emails at 30/user/hour, overflow → one summary.
- Templates: plain text + HTML, business name in the subject, **no lead phone/email in the subject**, link to the lead (login required).
- Sending domain with SPF, DKIM, DMARC (`p=quarantine` after warm-up).
- The bell polls `GET /notifications?unread=true` every 60 s (V1).

## 6. Observability for jobs
Metrics (pushed through Alloy to Grafana, also on the platform health page): queue depth and oldest-waiting age per queue, reminder lag p50/p95 (`sentAt − dueAt`), reminders by status, webhook events by status per provider, email error rate, last reconciler run.
Alerts: reminder lag p95 > 5 min for 10 min · any `dead` webhook event · reconciler or dispatcher silent for 3 min · email failures > 2% over 15 min · Redis unreachable.
