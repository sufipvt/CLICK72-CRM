# 12 — Data Privacy & Legal Compliance

> Engineering summary only — **not legal advice**. BP §9 requires the legal applicability of the Digital Personal Data Protection Act, 2023 (DPDP Act) and the DPDP Rules to be checked by a qualified professional before launch. Track that in Q-10.

## 1. Roles
- **Business customer (tenant)** — decides why and how its leads' data is used → generally the **Data Fiduciary** for lead data.
- **Click 72** — processes lead data on the tenant's behalf → generally a **Data Processor** for lead data; a **Data Fiduciary** for its own customers' account data (owner/employee names, emails, billing).
- **Data principals** — the leads (customers of our customers) and the tenants' employees.
- Contracts must state this: Terms of Service + **Data Processing Agreement** (DPA) with each tenant (BP §9 "appropriate contractual agreements").

## 2. Data inventory

| Data | Subjects | Purpose | Source | Retention |
|---|---|---|---|---|
| Lead name, phone, email, city/state, message, campaign info | Leads | manage enquiries & follow-ups for the tenant | tenant, website, Google, Meta | tenant-controlled; see 03-data-model §5 |
| Remarks, call outcomes, follow-ups | Leads (about), employees (by) | sales follow-up | employees | with the lead |
| Employee name, email, phone, role, activity | Tenant staff | accounts, permissions, reporting | owner invites | membership + 90 days after deactivation (activity stays attributed by id/name in history) |
| Login IPs, user agents, audit events | Users | security | system | 2 years (audit), 30 days (sessions) |
| Billing contact, invoices | Tenant | billing, tax | owner, Razorpay | as required by tax law (typically 8 years for invoices — confirm) |
| Card / bank data | — | **never stored** | Razorpay only | — |

Minimisation: no Aadhaar, PAN, DOB, health, financial or children's data fields in V1. A tenant "custom field" warning tells owners not to store sensitive personal data.

## 3. Product features required for compliance

| Requirement (BP §9) | Feature |
|---|---|
| Privacy policy & terms published | `/privacy`, `/terms`, `/dpa`, `/subprocessors` pages on the marketing/app domain, versioned; acceptance recorded at registration (version + timestamp) |
| Explain what & why | Privacy policy + in-app data section in Settings |
| Controller/processor responsibilities | ToS + DPA |
| Consent / lawful grounds | Tenants are responsible for consent on their forms; we provide: a recommended consent checkbox text for website forms, a `consent` field in the website payload stored on `lead_enquiries`, and Meta/Google form consent passes through. No bulk promotional messaging in V1 (BP §2.2) — BP §9: having a number ≠ permission to market. |
| Access / correction / deletion requests | Owner tools: *find all data for a phone/email* (search), export one lead's data (JSON/CSV), correct fields, **erase lead**: replaces PII with `[erased]`, nulls phone/email/message, keeps non-identifying counts for reports, writes audit `lead.erased`. Hard-deletes enquiries' PII and webhook payloads. Backups age out per retention. |
| Retention periods | 03-data-model §5; daily `maintenance.retention` job |
| Breach process | 04-security §12; notification to affected tenants without undue delay; Click 72 assesses its DPDP obligations (Board + data principals) with counsel |
| Protect from unauthorised access | 04-security |
| Subprocessors documented | `docs/subprocessors.md` + public page: hosting, database, object storage, email, Sentry, uptime monitor, Razorpay, (Meta/Google as sources) — with region of each |
| Avoid unnecessary data | §2 minimisation; logs redact PII |
| Tenant exit | Owner can export all leads (CSV) + activities (CSV) before closure; closure → 30-day read-only → deletion at 90 days |
| Meta requirements | Data deletion instructions URL / callback (required for the Meta app) |

## 4. Cross-border data
Hosting region (Q-01) determines where data sits. DPDP allows transfers except to countries the Government restricts; confirm the current notified list with counsel and record the region and every subprocessor's region in `docs/subprocessors.md`. A server in India (VPS or AWS Mumbai) keeps primary data in India if Click 72 or its customers prefer that.

## 5. Breach handling (engineering side)
1. Contain (04-security §12).
2. Within hours: scope — which tenants, which data, which period (audit logs + access logs).
3. Inform affected tenants (they are fiduciaries for lead data) with facts and mitigations.
4. Click 72 + counsel decide notifications under DPDP Rules timelines.
5. Record in `docs/incidents/` with remediation.

## 6. Pre-launch privacy checklist (feeds gate G4)
- [ ] Counsel review of DPDP applicability and documents (Q-10)
- [ ] Privacy policy, ToS, DPA, subprocessor list published and linked in app footer + registration
- [ ] Consent guidance and payload field for website forms
- [ ] Erase-lead and export-lead features tested
- [ ] Retention job running in production
- [ ] Logs and Sentry verified free of PII on a sample day
- [ ] Meta data-deletion URL live (before direct Meta integration)
- [ ] Breach runbook rehearsed once
