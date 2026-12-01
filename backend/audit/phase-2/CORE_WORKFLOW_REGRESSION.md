# Core Workflow Regression: Real Frontend (Stage B)

The Angular SPA was built (`ng build`) and served by the isolated backend on `:3100`. It was driven by Playwright (Chromium 153, headless) from outside the repository (`harness/ui/stageB-ui.js`), against a freshly dropped database with synthetic data only.

- Evidence: `evidence/B-ui-flow.json`, `evidence/B-ui-crawl.json`
- Screenshots: `screenshots/B-flow__*.png` and `screenshots/B-<actor>__*.png`

## 1. End-to-end workflow (new lab created through the UI): 23 steps, 23 PASS

| # | Step (role) | Result | Database / UI verification |
|---|---|---|---|
| 01 | Lab registration form (public) | PASS | lab stored `pending` / `pending` |
| 02 | Admin creates password from the invite link (public) | PASS | user active. The invite token was issued as the server would; email is disabled in the test environment. |
| 03 | Admin login while lab pending | PASS | refused: "Your lab registration is pending approval" |
| 04 | SuperAdmin clicks **Approve** on the dashboard card | PASS | approved, active, trial 10.00 days |
| 05 | SuperAdmin opens clinical screens | PASS | `/pathology/all-reports` → `/unauthorized`. `/reception/search-patient` opens but the API returns 403, so no data is shown (BUG-052, cosmetic). |
| 06 | LabAdmin login | PASS | lands on `/dashboard/pathology`; sidebar has Inventory and no "All Appointments" (hospital module off) |
| 07 | Create category head PATHOLOGY | PASS | stored in this lab |
| 08 | Create service head "UI HAEMOGLOBIN" ₹150 | PASS | stored in this lab |
| 09 | Create test category | PASS | stored in this lab |
| 10 | Create single-parameter numeric test definition | PASS | stored in this lab |
| 11 | Register patient | PASS | `PAT000001`, registration no. 1 (per-lab numbering) |
| 12 | Search patient | PASS | found; no other lab's patients shown |
| 13 | Cash receipt: search patient, add test, Pay Invoice | PASS | invoice receipt 1, total 150, PAID. The 404 on `appointments/registration/1` is the normal "no appointment" lookup. |
| 14 | Sample registration from receipt | PASS | registration stored |
| 15 | Scheduled tests | PASS | patient listed |
| 16 | Result entry (value 13.2) and save | PASS | report stored in this lab. The screen calls `GET /api/pathology-invoices`, which does not exist (404); this is a pre-existing broken call (BUG-040). |
| 17 | Report list and View | PASS | one row; the View modal shows the patient, receipt, lab numbers and result 13.2 |
| 17c | Print | PASS | the print view shows patient and result; no other lab's data. **The unverified report is printed "Electronically Verified" (BUG-012, Stage C, not assessed here).** |
| 18 | Dashboard | PASS | per-lab counts |
| 19 | Inventory | PASS | no other lab's items |
| 20 | Lab profile / settings | PASS | |
| 21 | Hospital module by direct URL `/appointments` | PASS | `/unauthorized` (ModuleGuard); the API also returns `MODULE_DISABLED` |
| 22 | Logout, then open a protected URL | PASS | redirected to `/auth/login` |

## 2. Page crawl: 87 page loads, 4 roles

| Actor | Pages | Result |
|---|---|---|
| LabAdmin A | 35 | 34 load with **0 API errors, 0 console errors, 0 page errors**; `/appointments` → `/unauthorized` (module off) |
| Technician A | 35 | Allowed pages load cleanly. Setup, lab-setup, cash-receipt and roles pages → `/unauthorized` (existing frontend role guards, unchanged); `/appointments` → `/unauthorized`. |
| Receptionist A | 8 | All load with 0 API errors, including the cash-receipt page (fixed in Stage B, BUG-053). One dev-mode Angular `NG0100` change-detection warning on the dashboard: pre-existing, development build only, no functional effect. |
| SuperAdmin | 9 | Super-admin dashboard, users, subscriptions, plans and roles load cleanly. Clinical pages → `/unauthorized`, except `/reception/search-patient` (BUG-052; API denies). |

## 3. Other functions checked

| Function | How | Result |
|---|---|---|
| Patient editing | API `PUT /api/patients/:id` own vs other lab (B-T-02/06) | own works; other lab 404 |
| Test master configuration | UI steps 07–10; API B-T-00 | PASS |
| Custom roles | B-R-01, B-R-02 (create a role, invite a user, grant a page, enforcement) | PASS |
| Dashboard counts | B-T-05 and UI step 18 | per lab |
| Invoice calculation and billing | UI step 13 (₹150 PAID); API invoices (B-T-00) | PASS for the basic flow. Discounts, partial payments, refunds, cancellations and rounding are **Stage F (not executed)**. |
| Report printing | UI step 17c | prints; verification stamp is Stage C |
| Lab profile | B-L-10, UI step 20 | PASS |
| Inventory | B-T-04/06/08/12, UI step 19 | PASS |
| Navigation | sidebar per role and module (crawl) | PASS |
| Frontend API error handling | 401 → logout (A-17 behaviour, step 22); 403 keeps the session and shows `/unauthorized` or an empty page | PASS. The SuperAdmin empty page is BUG-052. |

## 4. Builds

- `ng build --configuration development`: success.
- `ng build --configuration production`: success.
- Backend: `node --check` on 120 files, 0 failures; startup clean.

## 5. Not in scope (Stage C)

The clinical verification workflow is **not** safe yet. The print step shows the unconditional "Electronically Verified" label on an unverified report (BUG-012), and the reference-range logic (BUG-013) has not been changed.
