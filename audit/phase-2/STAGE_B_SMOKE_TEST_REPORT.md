# Stage B Smoke Test Report

## 1. Environment verification (done before any test)

| Check | Result |
|---|---|
| Local MongoDB | `mongod` 8.0 on `127.0.0.1:27018`, replica set `rs0`, data directory in the session scratchpad (outside the repository). Start script: `audit/phase-2/harness/start-mongo.sh`. |
| Backend | `:3100` via `audit/phase-2/harness/start-backend.sh` → `env.sh` (`MONGODB_URI=mongodb://127.0.0.1:27018/lab_p2_test`, `REPORTS_DB_NAME=lab_p2_reports`, `NODE_ENV=test`, synthetic `JWT_SECRET`, `OUTBOUND_EMAIL_MODE=disabled`, `PAYMENT_PROVIDER=mock`). |
| Isolation guards | `env.sh` refuses a non-local URI. `offline-preload.js` exits with code 97 if `MONGODB_URI` is not localhost, replaces nodemailer with an offline transport and blocks outbound HTTP(S). Startup log: `[audit-preload] active: local DB only, email captured, external HTTP blocked`, `Database: lab_p2_test`, `Host: 127.0.0.1`. Note: the log text still says "Connecting to MongoDB Atlas"; that is a hardcoded string in `config/database.js` and the URI is local. |
| Production | Atlas `LAbBook` was never contacted. `.env` was not modified. |
| Outbound | `evidence/blocked-outbound.log` does not exist, meaning no email or HTTP attempt was made. No WhatsApp or payment calls. |
| Port 3000 (Blog Agent Studio) | Not touched. It restarted by itself during the session (PIDs 22252 → 5400 → 9380); only the `:3100` process started for this work was ever stopped. |
| Uncommitted changes | Preserved; nothing committed or pushed. |
| Frontend build | `ng build --configuration development` succeeded. Output goes to the git-ignored `back-end/dist` (did not exist before). The backend on `:3100` serves it, so the browser tests use the real SPA against the isolated API. |

## 2. Smoke checks

| Check | Result | Evidence |
|---|---|---|
| Backend startup | Starts cleanly; `assertSecurityConfig()` passes; no startup errors. One Mongoose warning: "Duplicate schema index on {name:1}" (Prefix declares `unique` on the field and again on the schema; both are rewritten to `{labId,name}`; harmless). | backend log |
| Health endpoint | `GET /api/health` → 200 | B-G-01 |
| MongoDB connectivity | main DB and reports DB connected; report indexes ensured, including new `labId` indexes | backend log |
| Router registration | **28 routers mounted, 276 endpoints** found by runtime introspection of the Express route stacks (`tools/endpoint-inventory.js`). 2 router files unmounted (`auth-postgres.js`, `labs.js`, dead code). | `evidence/endpoint-inventory.json` |
| Model initialisation | 31 models load. 26 tenant + 2 hybrid carry the plugin; `Lab`, `User` and `SubscriptionPlan` do not. | P-00, `B-model-plugin-coverage.json` |
| Syntax | `node --check` on 120 backend JS files: 0 failures | runner |
| Login / logout | UI login for LabAdmin, Technician, Receptionist and SuperAdmin; logout clears storage and protected URLs redirect to `/auth/login` | `B-ui-crawl.json`, flow step 22 |
| JWT | invalid, expired, tampered and forged-with-old-secret tokens → 401; DB re-check on every request (deactivated user → 401 `USER_INACTIVE` at once) | A-16, A-17, B-A-01 |
| Password reset security | Stage A suite 27/27 | `STAGE_A_REGRESSION_REPORT.md` |
| Role-based access | gate sweep B-G-03/04/06, B-R-01/02 | `results-stageB-gate.json`, `results-stageB-misc.json` |
| Restart keeps passwords | 15 users, identical hashes and active flags after restart | `B-restart-result.txt` |

## 3. Endpoint inventory reconciliation (Phase 1: 278 → runtime: 276)

| Change | Count |
|---|---|
| Phase 1 static count (regex over source) | 278 |
| Removed in Stage A: duplicate `GET /users`, duplicate `GET /users-open`, `GET /__routes` | −3 |
| Never existed at runtime: inside `/* … */` comment blocks, but counted by the Phase 1 regex (`GET /api/appointments/counters/daily`, `…/counters/monthly`, `GET /api/pathology-invoice/registration/:registrationNo`) | −3 |
| Added in Stage B: `PUT /api/lab-management/labs/:id/suspend`, `…/reactivate`, `…/modules` | +3 |
| Self-registration: removed lab-less `POST /`, added `PATCH /:publicId/status` | ±0 |
| App-level `GET /api/health` (Phase 1 listed it separately) | +1 |
| **Runtime total** | **276** (277 after the closure added `POST /api/auth/logout`) |

The gate matrix has **275 rows**, because `serviceHeads.js` declares `DELETE /:id` twice; the second declaration is shadowed and never runs.

## 4. Global authentication gate (`results-stageB-gate.json`): 10 executed, 10 PASS

| ID | Check | Actual |
|---|---|---|
| B-G-01 | Anonymous request to all 275 endpoints | 244 protected → 401; 12 public reachable; 19 disabled → 410; **0 violations** |
| B-G-02 | Public endpoints return no patient or lab private data | 12 checked, 0 leaks |
| B-G-03 | SuperAdmin: every lab operational or clinical endpoint denied (all methods); platform GETs work | 0 violations |
| B-G-04 | LabAdmin of an approved lab: every protected GET reachable per policy; hospital endpoints → 403 `MODULE_DISABLED` | 0 violations |
| B-G-05 | LabAdmin GET sweep with random ids and params: no 5xx | 0 new 5xx. 1 pre-existing 500 reported as **BUG-050** (`CategoryHead.findByCategory` undefined at baseline; endpoint unused by the UI) |
| B-G-06 | Technician: 45 admin-only operations (master-data writes, deletes of patients/invoices/registrations/reports, counter admin, audit logs) | all 403 |
| B-G-07-C/D/E | pending / rejected / suspended lab: all protected endpoints, every method | 403 with `LAB_NOT_APPROVED` / `LAB_REJECTED` / `LAB_SUSPENDED`; 6 account/status endpoints remain reachable |
| B-G-08 | expired subscription | 403 `SUBSCRIPTION_INACTIVE`; 10 renewal/account endpoints reachable |

**Public allowlist (12 endpoints):**
- `GET /api/health`
- `POST /api/auth/{login, forgot-password, reset-password, create-password, request-reset-approval}`
- `POST /api/auth/reset-admin-password` and `GET /api/auth/users-open` — these return 410
- `POST /api/lab-management/register`
- `GET /api/subscription-plans`
- `POST /api/self-registration/by-code/:labCode`
- `POST /api/self-registration/:labId`

`POST /api/payments/webhook` is pre-allowlisted for Stage D; the route doesn't exist yet and returns 404.

**Disabled maintenance endpoints (19, now 410):**
- test stubs and the "Rahi Yadav" bulk update in `appointments`
- invoice `test`, `test-data` and `admin/*` backfills
- registration `test` and `backfill-invoice-ref`
- reports `admin/repair-links`
- master `cleanup-test-definitions`
- departments `migrate-department-ids` and `test-create`
- doctors `fix-names`
- the lab-less self-registration POST
- counter `fix-all`, `rebuild/*` and `ensure/*`

The source code is kept.

## 5. Stage B fixes made because of test results

| Found by | Problem | Fix | Retest |
|---|---|---|---|
| B-G-05 | **Regression (BUG-054):** report reads returned 500, because the raw wrapper used Mongoose's BSON `ObjectId` with the top-level `mongodb` v7 driver | Wrapper builds `labId` with the owning driver's `ObjectId` | B-G-05 (0 × 5xx), P-21 |
| UI flow | **Regression (BUG-055):** SuperAdmin shell's `GET /api/settings/me/lab` (own user settings) denied | Added to the SuperAdmin allowlist (caller-own data) | UI flow 04/05 |
| UI crawl | **BUG-053:** cash-receipt page auto-creates default category heads (receptionist 403 in a new lab; parallel `categoryId` race for admins) | Defaults seeded at approval; retry on id collision; `service-heads/seed` re-enabled as a tenant no-op | B-L-04b, UI crawl |
| B-S-05 | **BUG-056:** object values stored as `"[object Object]"` | String/number-only field values | B-S-05 |
| Duplicate-key messages | Errors named `labId` instead of the real field (compound per-lab indexes) | Pick the first non-`labId` key (categoryHeads, doctors, patients, auth, pathologyMaster, pathologyReports) | UI crawl (`categoryId already exists`) |
| B-T-06 | Consume on a foreign item answered 200 (no data changed) | Item lookup in the caller lab first → 404 | B-T-12 |
| B-T-06 | LabAdmin could not edit or delete doctors (legacy `authorizeRoles('Admin')`, pre-existing) | Role enforced by the gate (LabAdmin/Admin or `/setup/doctors` page grant) | B-T-12 |
| Custom roles review | Result entry would have been denied to custom roles granted the result-entry page | Gate honours existing `allowedRoutes` grants for master data and result entry | B-R-02 |
