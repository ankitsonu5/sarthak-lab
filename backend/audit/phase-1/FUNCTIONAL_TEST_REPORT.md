# Functional Test Report — Phase 1

All tests were executed on 2026-11-24 against an **isolated environment**. No production system was touched.

## 1. Test environment and safety controls

| Item | Value |
|---|---|
| Database | Local `mongod` 8.0 on `127.0.0.1:27018`, data directory in a temporary scratch folder. DBs `lab_audit_test` + `hospital_management` (the latter is created by the hardcoded report DB name). Reset twice during the run. |
| Production DB | **Not contacted.** `.env` points at Atlas db `LAbBook` with `NODE_ENV=production`, so it was overridden through environment variables. dotenv does not override variables that are already set. |
| Backend | `node minimal-server.js` on **port 3100** instead of 3000. Port 3000 was already in use by another, unrelated local project, which was left untouched. |
| Frontend | `ng serve --configuration development --port 4201` with an audit proxy config (`harness/proxy.audit.json`) pointing to 3100. Same as `proxy.conf.json` except for the port. |
| Email | `harness/offline-preload.js` was loaded with `node --require` and replaces `nodemailer.createTransport` with a JSON transport. **0 emails were sent.** No SMTP was configured in the test DB. |
| Payments / WhatsApp | No Razorpay keys (and the package is not installed). WhatsApp links were not clicked. |
| Data | Only synthetic records (`*@audit.test`, patients named "Synthetic…", "Uiflow"). |
| Source code | **Not modified.** All harness code lives in `audit/phase-1/harness/`. |
| Browser | Playwright 1.58 driving the installed Chromium 153, headless, 1440×900 plus a 390×844 mobile check. |

## 2. Totals

| Metric | Value |
|---|---|
| Modules discovered | 13 top-level lazy feature modules + 5 nested setup modules + 3 orphan modules (21) |
| Backend routers / endpoints | 30 router files (28 mounted) / 278 endpoints |
| Routed URL patterns | ~105 (~75 without the duplicate `/pathology-module/*` set) |
| Distinct pages opened in the browser | **73** (88 page loads across 4 roles + 2 mobile) |
| Screenshots | 118 |
| Test cases in TEST_CASES.csv | 204 |
| **Executed** | **174** |
| PASS | 119 |
| FAIL | 43 |
| PARTIAL | 10 |
| NOT IMPLEMENTED | 5 |
| BLOCKED | 1 |
| NOT TESTED (listed explicitly) | 26 |

Page-load PASS means the page rendered with no console, page or API errors. That says the page *opens*. It does **not** mean the feature works. Feature-level verdicts come from the API and workflow tests.

## 3. Results by module (runtime)

| Module | Result | Key evidence |
|---|---|---|
| Authentication | Login, invalid credentials, expired or tampered JWT, disabled user and logout all **PASS**. Password reset via the NoSQL-injected token **FAIL (P0)**. Unauthenticated admin reset **FAIL (P0)**. Reset tokens stored in plaintext **FAIL**. The invalid-login UI keeps spinning **PARTIAL**. | TC-AUTH-001..017 |
| RBAC | LabAdmin blocked from creating a SuperAdmin **PASS**. LabAdmin blocked from `/super-admin` UI **PASS**. Public `/users-open` **FAIL**. | TC-RBAC-*, TC-AUTH-017 |
| SuperAdmin / Labs | Listing, approve and plan-create denial **PASS**. Auto-approval, no reject/suspend for live labs, and non-atomic registration **FAIL**. | TC-LAB-*, BUG-018/019 |
| Subscription / Payments | Expiry enforced only on tenant-mounted routes **FAIL**. Payment verify unusable ("Lab not found") **FAIL**. Demo order id upgrades to premium **FAIL (P0)**. | TC-SUB-* |
| Patient | Register, validation, list isolation, get-by-id isolation and search isolation **PASS**. Unauthenticated update/delete **FAIL (P0)**. No duplicate detection **FAIL**. Gender defaults to Female **FAIL**. | TC-PAT-*, TC-FLOW-01..05 |
| Self-registration | Submit **PASS**. Anonymous read of submissions **FAIL (P0)**. Stored in a JSON file, not Mongo **FAIL**. | TC-SELF-* |
| Pathology master | UI create category, service head and numeric test **PASS functionally**. Anonymous write access and data shared across labs **FAIL (P0)**. | TC-MST-*, TC-FLOW-06..09 |
| Billing | Invoice creation through the UI with a correct total, PAID and `labId` **PASS**. Cross-lab invoice read **FAIL (P0)**. Page-load side-effect writes **FAIL**. Discount, partial payment, refund and cancellation **NOT TESTED**. | TC-FLOW-10, TC-XT-003, TC-FLOW-18 |
| Pathology workflow | Sample registration **PASS** but with a hardcoded doctor/department **FAIL**. Scheduled tests **PASS**. Result save works, but the report has no `labId`, is "Completed" immediately, is authored by "Current User" and is flagged "normal" without a range **FAIL (P0)**. | TC-FLOW-11..13 |
| Clinical report / print | Print renders **PASS functionally**. "Electronically Verified" on unverified reports, wrong branding and wrong patient ID **FAIL**. No PDF download **NOT IMPLEMENTED**. Cross-lab read **FAIL (P0)**. | TC-FLOW-14..16, TC-XT-001/002 |
| Inventory (API) | Create, batch, consume, low-stock and expiring **PASS**. Cross-lab visibility **FAIL (P0)**. | TC-INVT-* |
| Dashboard | Unauthenticated and aggregated across labs **FAIL (P0)**. The lab dashboard counted an anonymous report **FAIL**. | TC-DASH-*, TC-FLOW-17 |
| UI page loads | 80 clean, 4 with console/API errors (cash-receipt ×3, forgot-password 404 asset), 4 routed pages render Not Found. The default Pathology user is locked on the subscription page. | TC-UI-* |

## 4. Workflow executed through the browser (LabAdmin, lab A)

1. Setup → Category Heads → Service Registration: PATHOLOGY / "AUDIT HAEMOGLOBIN" / ₹150. Saved with 201 immediately on **Add**.
2. Setup → Test Master: category "AUDIT HAEMATOLOGY" created (201). A duplicate attempt created no second record.
3. Setup → Test Entry → Single parameter: numeric test linked to the service head, 201. **No reference range was entered**, per the instruction not to invent clinical ranges.
4. Patients → Register: empty submit showed validation; a valid submit gave 201 `PAT000004` and redirected to cash receipt.
5. Billing → Receive Cash: search reg no 5, add the test, **Pay Invoice ₹150** gave 201 `INV1` (DB: PAID, `labId` ✔).
6. Register Sample: saved 201. Doctor and Department were auto-filled as "SHALYA CHIKITSA".
7. Scheduled Tests: row shown as "Registration Done / Sample Pending".
8. Generate Report: result 13.2 entered → **SAVE ONLY** → 201 `RPT000002`.
9. All Reports → Print: report rendered (see screenshots `flow__41_report_action_0_row1.png`).

The DB was checked after each write (mongosh output is captured in the session).

## 5. Untested functionality

Untested items are listed with status NOT TESTED / BLOCKED in TEST_CASES.csv (TC-NT-001..030). The main ones:
- Billing: discount, partial payment, refund, cancellation; cash reports compared against the DB.
- Clinical: H/L flags, age/gender-specific ranges and multi-page output. These need validated reference ranges from the lab; none were invented.
- Templates: report templates and logo/branding upload.
- Lab administration: SMTP, custom-role UI, doctors/prefixes/counters CRUD, plan CRUD in the UI, trial extension.
- Inventory UI, patient edit and history.
- WhatsApp sharing and live Razorpay checkout (BLOCKED).

## 6. Verified at runtime vs. static

- **Runtime-verified:** everything in this report and every BUG_TRACKER row with `Verification=RUNTIME` (35 of 48).
- **Static only:** API_INVENTORY.md, DATABASE_MODEL_INVENTORY.md, ROLE_PERMISSION_MATRIX.md and MODULE_INVENTORY.md were produced by code reading. Their finding IDs (API-*, DB-*, RBAC-*, FE-*) are marked "STATIC". Wherever a static finding was reproduced, BUG_TRACKER cross-references it in "Related static IDs".

## 7. Test-run side effects

All side effects were confined to the throwaway local database. During testing, the SuperAdmin password in that test DB was changed by the injection test and the Admin password by the admin-reset test. Both are synthetic accounts.
