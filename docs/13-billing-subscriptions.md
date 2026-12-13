# 13 — Subscriptions & Billing

BP §14: required **before commercial subscription sales**, not before internal use. Built in Phase 9 (backendPlan §8); until then every tenant is on an internal/trial plan set by Super Admin.

## 1. Plans (illustrative — prices and limits set by Click 72, Q-06)

| | Starter | Growth | Pro |
|---|---|---|---|
| Users | 3–5 | 10–15 | 25+ |
| Manual entry, follow-ups, reminders | ✅ | ✅ | ✅ |
| Lead integrations | website only | website + Google + Meta (bridge) | all + direct Meta |
| Reports | basic | full | full + scheduled digest |
| Auto-assignment | ❌ | ✅ | ✅ |
| Support | email | email | priority |

Limits live in `plans.limits` (jsonb) and are enforced server-side at the action that would exceed them (`PLAN_LIMIT_REACHED`): inviting/reactivating users, creating integrations, features flags. Downgrade never deletes data — excess users must be deactivated by the owner before the downgrade takes effect; integrations above the limit are paused.

## 2. Payment provider: Razorpay Subscriptions
- Plans created in Razorpay (monthly + yearly per tier); ids stored in `plans`.
- Checkout: API creates a Razorpay subscription → frontend opens Razorpay Checkout with `subscription_id` → **the browser's success callback is NOT trusted** (BP §14). The tenant becomes `active` only when the verified webhook arrives (`subscription.activated` / `subscription.charged`). The UI shows "confirming payment…" and polls `/billing`.
- Webhook `/hooks/razorpay`: verify `X-Razorpay-Signature` (HMAC-SHA256, webhook secret) on the raw body; dedupe by event id; process in `billing.webhook.process`.
- Events handled: `subscription.authenticated`, `.activated`, `.charged`, `.pending`, `.halted`, `.cancelled`, `.completed`, `.updated`, `payment.failed`, `invoice.paid`.
- We store ids, amounts, status, invoice references only. **No card/UPI/bank details** (BP §14).
- India-specific: GST on invoices (Click 72 GSTIN, customer GSTIN optional field, place of supply) — confirm invoicing approach with the accountant (Q-11); Razorpay invoices or our own numbered invoices (PDF to private storage).
- UPI AutoPay / e-mandate limits and RBI recurring-payment rules are handled by Razorpay; our UI must show the pre-debit notification state when Razorpay reports it.

## 3. Tenant status machine (grace policy — proposal, Q-06)

```
trial (14 days) ──pay──▶ active ◀──pay── past_due
   │ expires                 │ charge fails      │ 7 days grace (full access + banner + emails day 0/3/6)
   ▼                         ▼                   ▼
read_only ◀──────────────────────────────── read_only (view + export only, no manual edits; integrations still RECEIVE leads so nothing is lost)
   │ 30 days                                     
   ▼
suspended (login shows billing page only; data retained)
   │ 60 days + notices
   ▼
closed (export window per 12-privacy, then deletion)
```
- Super Admin can extend grace or comp a tenant (audited).
- Renewal reminders 7 and 1 days before annual renewal; failed-payment notifications per Razorpay events (BP §14).

## 4. Billing UI (owner only)
Current plan & cycle · next renewal date · usage vs limits (users, integrations) · change plan (upgrade immediate with proration as Razorpay supports; downgrade at period end) · cancel (at period end) / resume · payment history & invoices (download) · billing contact & GSTIN.

## 5. Tests
Razorpay test mode end-to-end on staging; signature tampering; duplicate events; out-of-order events (use event `created_at` + subscription state to ignore stale transitions); browser success without webhook → stays pending; limits on downgrade.
