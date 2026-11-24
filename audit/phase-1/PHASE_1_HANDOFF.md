# Phase 1 Handoff — Application Discovery & Functionality Audit

Date: 2026-11-24 · Scope: whole repository plus the running application (isolated) · Status: **Phase 1 complete. No source code changed. Phase 2 not started and awaiting approval.**

## 1. Immediate actions for the owner (outside Phase 2 code work)

These involve no code changes, but they should not wait:

1. **Rotate credentials.** Atlas DB user/password, `JWT_SECRET`, admin/SuperAdmin passwords, and the Gmail app password hardcoded in `back-end/utils/mailer.js`. `.env` and several scripts containing them are committed to git (BUG-001/002). Check whether `github.com/ankitsonu5/sarthak-lab` is public; the audit could not verify this because the `gh` CLI was unavailable.
2. **Stop running local development against the Atlas DB.** `.env` has `NODE_ENV=production` and db `LAbBook`, and each server start resets default user passwords (BUG-016).
3. If the deployed server (`103.181.200.73`) runs this code, **the P0 issues below are exploitable now**. In particular, SuperAdmin takeover via password reset (BUG-003), anonymous admin reset (BUG-004), and anonymous patient delete and report injection (BUG-005/006).

## 2. Numbers

| | |
|---|---|
| Modules discovered | 21 Angular modules (13 lazy top-level + 5 nested setup + 3 orphan) · 30 backend routers (28 mounted) · 30 Mongoose models + 1 raw collection |
| Endpoints | 278 (134 unauthenticated; ~210 without tenant filtering) — static count |
| Pages | ~105 routed URL patterns; **73 distinct pages opened in a real browser** (88 loads, 4 roles) |
| Test cases | 204 total · **174 executed** · **119 PASS · 43 FAIL · 10 PARTIAL · 5 NOT IMPLEMENTED · 1 BLOCKED** · 26 NOT TESTED |
| Issues (BUG_TRACKER.csv) | **48** · **P0: 17 · P1: 21 · P2: 8 · P3: 2** · 35 runtime-verified, 12 static, 1 not-implemented |
| Static findings in inventories | API-001..029, DB-*, RBAC-001..010, FE-001..013 (cross-referenced in BUG_TRACKER) |
| Screenshots | 118 in `screenshots/` |

## 3. P0 issues (runtime-verified unless noted)

| ID | Issue |
|---|---|
| BUG-001 | Production secrets committed to git (static/git) |
| BUG-002 | Hardcoded Gmail SMTP credentials (static) |
| BUG-003 | NoSQL injection in `/reset-password` → any account incl. SuperAdmin taken over |
| BUG-004 | `/reset-admin-password` works without auth or key |
| BUG-005 | Patient update/delete without auth |
| BUG-006 | Pathology reports CRUD without auth; injected reports show in every lab, "Electronically Verified" |
| BUG-007 | Cross-lab read of reports, invoices, registrations by receipt number |
| BUG-008 | Inventory shared across labs |
| BUG-009 | Dashboard public and aggregated across labs |
| BUG-010 | Test master writable anonymously, shared across labs |
| BUG-011 | Fake `order_demo_` payment upgrades plan |
| BUG-012 | No verification/approval; every report stamped verified |
| BUG-013 | Result flagged "normal" without a reference range |
| BUG-014 | Self-registration PHI readable anonymously |
| BUG-015 | Public user directory `/api/auth/users-open` |
| BUG-016 | Startup resets passwords; dev runs on production DB |
| BUG-017 | LabAdmin → Admin escalation; Admin lists all users and tokens (static) |

The P1/P2/P3 list is in BUG_TRACKER.csv.

## 4. What works (runtime PASS)

- Login and logout, JWT expiry and tamper rejection, disabled-user blocking, and forgot-password responses that do not enumerate accounts.
- SuperAdmin lab overview, and LabAdmin blocked from SuperAdmin areas (UI and API).
- Patient registration with validation; patient list, get and search isolated per lab.
- End-to-end UI flow: service head → test definition → patient → invoice (correct total, PAID) → sample registration → scheduled tests → result entry → print.
- Inventory API: create, batch, FEFO consume, low-stock and expiring endpoints.
- 80 of 88 page loads were clean (no console, page or API errors).

## 5. Recommended Phase 2 priorities

Ordered by risk, using the existing stack only (Angular 20, Express 5, Mongoose) with no rebuild.

**Sprint 0: security emergency (1–3 days)**
1. Credential rotation and history purge (owner); add `.env.example`; separate dev/prod configuration.
2. Make `/api` default-deny: mount `authenticateToken` globally with an explicit public allowlist (login, forgot/reset with string-typed tokens, lab register, public self-register submit, plan list, health).
3. Fix the reset flows: string-coerce and hash tokens, remove `/reset-admin-password` and `/users-open`, and remove the hardcoded JWT fallback, mailer credentials and demo payment branch.
4. Stop `ensureDefaultUsers` from resetting passwords; make seeding a one-off script.

**Sprint 1: tenant isolation (about 1–2 weeks)**
5. Add `labId` (required, indexed) to every tenant-owned model and backfill. Apply `multiTenantMiddleware` globally after auth. Add a Mongoose plugin that enforces a `labId` filter on find/update/delete.
6. Move `pathologyReports.js` off the raw MongoClient and the hardcoded DB name onto a Mongoose `PathologyReport` model in the main DB.
7. Per-lab counters and compound unique indexes (`labId + patientId/receipt/report`). Make lab registration transactional.
8. Regression: re-run `harness/api-tests.js` (TC-XT-*, TC-PAT-007/008, TC-RPT-*, TC-INVT-002, TC-DASH-*) as the acceptance gate.

**Sprint 2: clinical safety (about 2 weeks)**
9. Report status workflow (Draft → Entered → Verified → Released → Amended) with server-enforced roles. Print the verification stamp and signatory only after verification. Lock released reports and keep amendment history. Record `createdBy`, `verifiedBy`, `releasedBy` from `req.user`.
10. Server-side flag computation from lab-configured ranges (age/gender aware). No default "normal". Remove the hardcoded CBC/cholesterol fallbacks. Add configurable critical values. **Clinical ranges must come from the lab's validated master; none will be invented.**
11. Remove the legacy defaults (SHALYA CHIKITSA, gender default Female). Use the UHID on reports. Apply lab branding on print and PDF.

**Sprint 3: commercial readiness**
12. Subscription: real gateway verification and webhooks; consistent expiry enforcement; suspend/reactivate; approval policy decision.
13. Billing completeness tests (discount authorisation, partial payment and dues, refund, cancellation, daily cash compared against the DB).
14. Sample lifecycle with barcode labels; worklists; PDF download and secure patient share link.
15. PHI-free logging; upload restrictions; XSS escaping; clear the cache on logout.

**Later (after approval):** UI/UX consolidation (UI_UX_INITIAL_AUDIT.md), removal of legacy HMS modules, and the remaining items in COMMERCIAL_FEATURE_GAPS.md.

## 6. Decisions needed from the owner before Phase 2

1. Should labs be **auto-approved** or **manually approved** by SuperAdmin? (BUG-018)
2. Should the SuperAdmin see lab clinical data (currently blocked in the UI)?
3. Should the legacy hospital modules (OPD/IPD, rooms, appointments, radiology billing) be kept, hidden per tenant, or removed?
4. Who supplies the validated reference-range and critical-value master data?
5. Payment gateway choice and keys (Razorpay?) and GST invoicing requirements.

## 7. Deliverables index (`audit/phase-1/`)

| File | Content | Basis |
|---|---|---|
| APPLICATION_ARCHITECTURE.md | Topology, layers, tenancy, data flow | Static + runtime |
| MODULE_INVENTORY.md | Frontend modules, pages, actions, services, FE-* findings | Static |
| API_INVENTORY.md | All 278 endpoints with auth/tenant status, API-* findings | Static |
| DATABASE_MODEL_INVENTORY.md | 30 models, DB-* findings | Static |
| ROLE_PERMISSION_MATRIX.md | Roles × capabilities, RBAC-* findings | Static |
| FUNCTIONAL_TEST_REPORT.md | Environment, totals, per-module runtime results | Runtime |
| UI_UX_INITIAL_AUDIT.md | UX-01..16 | Runtime screenshots |
| COMMERCIAL_FEATURE_GAPS.md | Essential / recommended / future | Analysis |
| BUG_TRACKER.csv | 48 consolidated issues with all required fields | Runtime + static |
| TEST_CASES.csv | 204 test cases with status | Runtime |
| screenshots/ | 118 PNGs | Runtime |
| harness/ | Re-runnable API and browser tests, email-blocking preload, audit proxy, raw JSON results | Tooling |

## 8. Limitations

- Port 3000 was already in use by an unrelated process, so the backend ran on 3100 via a copy of the proxy configuration.
- The H/L flag, age/gender range, critical value and multi-page tests were not run, because validated ranges were not available and none were invented.
- Billing edge cases, SMTP sending, WhatsApp and live payments were not executed (see TEST_CASES TC-NT-*).
- Static inventories were produced by code reading; only the items marked RUNTIME in BUG_TRACKER were reproduced.
- All audit processes (backend :3100, Angular :4201, mongod :27018) were stopped after testing. The unrelated process on :3000 was not touched.
- **Side effect found and reverted:** the self-registration endpoint writes to the **tracked repository file** `back-end/database/self-registrations.json` (BUG-029). The two synthetic entries the test added were removed with `git checkout`. `git status` now shows only the new `audit/` folder.

**Phase 1 stops here. No fixes will be implemented without your approval.**
