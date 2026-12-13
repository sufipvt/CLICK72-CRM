# 07 — Lead Capture Integrations

BP M9. Order of delivery follows BP §17: *make the CRM work without integrations first; do not let API approvals hold up the project.*

| Integration | V1 approach | External approval needed | Phase |
|---|---|---|---|
| Website forms | Signed webhook / API key endpoint + copy-paste snippets | none | Phase 6 |
| Zapier / Pabbly / Make | Same endpoint, `X-Api-Key` mode | none | Phase 6 |
| Google Ads lead forms | Google's native **lead form webhook** (URL + key) | **none** (no developer token needed for webhook delivery) | Phase 6 |
| Meta Lead Ads — bridge | Via Zapier/Pabbly "Facebook Lead Ads → Webhook" into the Zapier endpoint | none | Phase 6 |
| Meta Lead Ads — direct | Meta app + OAuth + Page subscription to `leadgen` + Graph API fetch | **Meta App Review + Business Verification** (weeks) | Paperwork from Phase 0; ships in Phase 10 (V1.1) |
| WordPress plugin | later, if demand (BP M9-C) | — | V2 |

> BP M9-B warns about Google Ads API developer tokens. That applies to **pulling** leads through the Google Ads API. The native lead-form webhook pushes leads to our URL and needs no API access. We only need the API later for things like campaign sync — out of V1.

## 1. Common model
- An **integration** = one endpoint for one tenant (`public_key` in the URL, secret encrypted).
- Each integration maps to a `lead_source` (default) and optional field mapping (`config.mapping`: incoming key → lead field / `custom.<key>`).
- Every inbound request becomes a `webhook_events` row → processed by the worker (06 §4). Same duplicate logic for every source.
- Health per integration: `active` (success in last 7 days or no traffic), `error` (≥ 5 consecutive failures), `expired`/`revoked` (Meta token), `paused` (by owner). Shown on the Integrations page as green/amber/red with last event time, plus an events log (masked) and *Retry* on failed events.
- **Test mode**: "Send test" button and Google's `is_test: true` → processed through validation but stored as `test`, no lead created, shown in the log.

## 2. Website / Zapier endpoint

`POST https://api.click72.com/api/v1/hooks/website/{public_key}`

Auth modes (chosen when creating the integration):
1. **Signed (recommended for websites with a backend):** header `X-C72-Signature: t=1733123456,v1=<hex(hmac_sha256(secret, t + "." + raw_body))>`. Reject if |now − t| > 300 s.
2. **API key (for Zapier/Pabbly/Make, plain HTML forms posting via a backend):** header `X-Api-Key: <secret>`.
Never put the secret in browser JavaScript. For static sites with no backend we provide a tiny serverless snippet (Cloudflare Worker / Netlify function) in `docs/integrations/website.md` that holds the key server-side, plus a honeypot field and Turnstile guidance against spam.

Idempotency: `Idempotency-Key` header if sent, else `sha256(raw_body)` within 24 h → `external_event_id`.

Required: `name`, `phone`. Optional: `email`, `message`, `source`, `campaign`, `form_id`, `utm{}`, `custom{}` (≤ 20 keys, values ≤ 500 chars). Unknown top-level keys are ignored (logged as warning in the event).

Responses: `202 {"status":"accepted","event_id":"…"}` · `401` bad auth · `413` too large · `422` invalid with errors · `429` rate limited.

Deliverables for customers: `docs/integrations/website.md` with curl, PHP, Node, Python, and Zapier screenshots/steps.

## 3. Google Ads lead form webhook

Setup steps shown in the UI:
1. Google Ads → campaign → Assets → Lead form → *Lead delivery* → *Webhook integration*.
2. Paste **Webhook URL** `https://api.click72.com/api/v1/hooks/google/{public_key}` and **Key** (our generated secret).
3. Click *Send test data* → our log shows a test event.

Processing: verify `google_key` == secret (constant-time); `external_event_id = lead_id`; map `user_column_data[]` by `column_id` (`FULL_NAME`, `FIRST_NAME`+`LAST_NAME`, `PHONE_NUMBER`, `EMAIL`, `CITY`, `REGION`, `POSTAL_CODE`, custom questions → `custom`); store `campaign_id`, `form_id`, `gcl_id`, `adgroup_id`, `creative_id` in `external_ref`; `is_test` → test event.
Respond `200` quickly (Google retries on non-2xx).

## 4. Meta Lead Ads

### 4.1 V1 bridge (no approval wait)
Customer creates a Zap/Pabbly flow: trigger *Facebook Lead Ads – New Lead* → action *Webhook POST* to their **Zapier** integration URL with `X-Api-Key`. Field mapping guide in docs. Works on day one.

### 4.2 Direct (V1.1, after approval) — start the approval in Phase 0
Prerequisites owned by **Click 72** (BP §20): Meta Business account, Business Verification, a Meta app (type *Business*), privacy policy URL, data deletion instructions URL, App Review for: `leads_retrieval`, `pages_show_list`, `pages_read_engagement`, `pages_manage_metadata`, `ads_management` (only if needed for form listing), `business_management` (if pages are in Business Manager). Screencast of the flow on staging is required for review.

Flow (BP M9-A steps 1–10):
1. Owner clicks *Connect Facebook* → OAuth (Facebook Login for Business) with `state` (CSRF, bound to session, 10 min) and PKCE where supported.
2. Callback: exchange code → long-lived user token → list pages → owner selects page(s) and form(s).
3. Store **page access token** encrypted; subscribe the app to the page's `leadgen` webhook field.
4. Meta → `POST /hooks/meta` with `X-Hub-Signature-256` (app secret) containing `page_id`, `form_id`, `leadgen_id`.
5. Map `page_id` → integration (tenant). Unknown page → store event as rejected.
6. Worker fetches `/{leadgen_id}?fields=field_data,created_time,ad_id,ad_name,adset_name,campaign_name,form_id` with the page token.
7. Validate → duplicate check → save → assign → notify.
8. Token problems (`OAuthException` codes 190/200/10) → integration `expired`/`revoked`, owner notified to reconnect (BP §15), events kept as `failed` and **re-processable after reconnect** (lead not lost).
9. Daily health check calls `/me/permissions` / `debug_token`; warns 7 days before any known expiry.
10. Data deletion callback endpoint (required by Meta) documented in 12-privacy.

Never ask for Facebook passwords (BP M9-A). Tokens are never sent to the browser.

## 5. Field normalisation (all sources)
- Name: trim, collapse spaces, max 120; if missing but email present → local-part; else reject `422`.
- Phone: parse with tenant `default_country`; store raw + E.164; invalid → keep raw, `phone_valid=false`, flag on lead (BP §15 "validate and flag").
- Email: lowercase, RFC-ish validation; invalid → dropped into `custom.invalid_email`.
- Strip HTML/control chars from all text; length caps per 03-data-model.

## 6. Monitoring (BP §2.1 #24, M9 "failure handling")
- Do not silently discard: every request leaves a `webhook_events` row (rejected ones without payload).
- Retries per 06 §2; duplicate-safe by unique event id.
- Owner notified when an integration enters `error`/`expired` (max once per 6 h), with a link to the events log.
- Platform health page: per-provider success rate, dead events, integrations in error.
- Manual lead entry is always available (BP §25).
