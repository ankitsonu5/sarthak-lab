# Stage B Handoff: API Authorization and Tenant Isolation

Branch `phase-2/security-stabilization`. After the closure pass, Stage B is **committed locally on this branch (not pushed)**. Nothing has been pushed or deployed; no production data was touched; Stage C has not started.

## 0. Stage B closure (second pass)

| Item | Result | Evidence |
|---|---|---|
| BUG-051 migration | `back-end/scripts/migrate-tenant-labid.js`. Dry run is the default. `--apply --confirm` journals every change. `--rollback <runId>` restores the exact prior state. Remote DBs are refused without explicit backup flags. **Tested on synthetic local data only: 11/11 PASS.** **BUG-051 stays OPEN** as the production deployment blocker until the real migration is approved, executed and verified. | `BUG-051_MIGRATION_RUNBOOK.md`, `evidence/results-stageB-migration.json` |
| Private `/uploads` (BUG-034, now FIXED) | Static serving removed. A request needs either an HttpOnly, SameSite=Strict media cookie scoped to `/uploads` (set at login, cleared by `POST /api/auth/logout`) or a Bearer token. A file is served only if a record of the caller's lab references it, with `no-store` and `nosniff` headers. Verified: anonymous 401; other lab 404; SuperAdmin requesting doctor photos 404; path traversal 404; deactivated user 401; after logout 401. In the browser the image loads while logged in and is gone after logout. | B-U-01..06, B-T-11, UI flow step 19b |
| Insecure TLS (BUG-057, new, FIXED) | `NODE_TLS_REJECT_UNAUTHORIZED=0` comes from this development session's environment, not from the repository or the Windows user/machine variables. The server now **refuses to start in production** when it is set, and re-enables certificate verification elsewhere unless `ALLOW_INSECURE_TLS=true`. | B-TLS-01 |
| Custom roles and destructive actions | Every `DELETE` in lab areas is now LabAdmin/Admin only, and page grants never authorise deletion. A custom role granted **every** page was refused all 23 destructive or administrative actions: deletes, counter reset/sync, audit logs, user/role/module management, lab suspension. Built-in non-admin roles get the same result. Granted create/edit still works; a LabAdmin can still delete. | B-R-03, B-G-06 |
| BUG-052 (now FIXED) | Reception, billing, cash-receipt and reporting routes are guarded; the SuperAdmin is sent to `/unauthorized`. | UI crawl, flow step 05 |
| BUG-050 (now FIXED) | `CategoryHead.findByCategory` implemented and tenant-scoped; the endpoint no longer returns 500. | B-R-04, B-G-05 |
| Also fixed | Profile-picture uploads are role-checked **before** the file is stored (rejected uploads used to leave files on disk). UI evidence no longer stores session tokens. | B-U-02, B-U-06 |

**Final regression** on a freshly dropped database:
- **148 API/DB tests, 148 PASS.**
- **Browser:** 24/24 workflow steps and 87 page loads, 0 page errors.
- **Restart:** all 15 password hashes unchanged.
- **Builds:** development and production `ng build` succeed.

## 1. Verdict

| Completion-gate item | Status | Evidence |
|---|---|---|
| Backend smoke tests pass | **Met** | `STAGE_B_SMOKE_TEST_REPORT.md` |
| Stage A security regression passes | **Met**: 27/27 | `STAGE_A_REGRESSION_REPORT.md` |
| Unauthorized protected API access prevented | **Met**: 244 protected endpoints → 401 anonymous, 0 violations | B-G-01 |
| Tenant isolation verified | **Met**: 28/28 models, raw wrapper, 13/13 API isolation tests (uploads now private) | `TENANT_ISOLATION_TEST_REPORT.md`, `TENANT_MODEL_COVERAGE.csv` |
| Lab approval restrictions work | **Met** | `LAB_APPROVAL_TEST_REPORT.md` |
| SuperAdmin clinical-data restriction works | **Met** (API and frontend; BUG-052 fixed) | B-G-03, P-14, UI crawl |
| Self-registration stored securely in MongoDB | **Met** for new submissions; legacy file records not yet migrated (Stage E) | `SELF_REGISTRATION_TEST_REPORT.md` |
| Previously working core workflow passes regression | **Met** in the browser, end to end | `CORE_WORKFLOW_REGRESSION.md` |
| Unresolved critical issues reported | **Met** | `REMAINING_ISSUES.md` |

**Stage B is complete and committed locally (not pushed). It is NOT deployable to the current production database until BUG-051 (labId backfill and index migration) is resolved.** The product remains **NO-GO for commercial use**: Stage C (clinical verification, reference ranges) and Stage D (payments) P0 items are still open.

## 2. Totals (final clean run on a freshly dropped database)

| Item | Count |
|---|---|
| Endpoints discovered (runtime introspection) | **277** (28 mounted routers; Phase 1's 278 reconciled in the smoke report section 3; +1 `POST /api/auth/logout` added in the closure) |
| Endpoints tested (gate sweep, anonymous) | **276** distinct method+path (1 shadowed duplicate): 244 protected, 13 public, 19 disabled |
| Endpoint × actor checks in the matrix | **1,643**: anonymous 275; SuperAdmin 216 (every method outside platform areas, plus GETs inside them); LabAdmin GET sweep 131; Technician role rules 45; pending, rejected, suspended and expired lab 244 each |
| Database models tested | **28** tenant/hybrid models (all models with lab data) + raw `reports` collection; 3 platform models verified as not plugin-scoped |
| API and DB tests executed | **148** = Stage A 27 + plugin 50 + gate 10 + tenant 13 + misc 15 + lifecycle 11 + self-registration 11 + migration 11 |
| Passed | **148** |
| Failed | **0** |
| Partial | **0** |
| Blocked | **0** |
| Browser tests | **111**: 24 end-to-end workflow steps (24 PASS) + 87 page loads across 4 roles (0 page errors; 0 unexpected API errors). Dev and production `ng build` succeed. |
| Not executed | Stage C/D/E/F test areas (verification workflow, payments, migrations, billing edge cases) are out of Stage B scope. Phase 1 cases not retested are listed in `UPDATED_TEST_CASES.csv`. |

Superseded runs (kept honest):
- Earlier iterations failed for reasons later fixed in the product (BUG-053, 054, 055, 056; LabAdmin doctor edit; consume 404) or in the test harness (environment not loaded, rate limiter exhausted by a previous run, leak detection and URL construction). The final numbers above come from one uninterrupted run (`harness/run-stageB.sh`).

## 3. P0 issues

| ID | Status after Stage B |
|---|---|
| BUG-003, 004, 015, 016, 017 | FIXED in Stage A (re-verified, 27/27) |
| BUG-005 anonymous patient update and delete | **FIXED, verified** |
| BUG-006 reports CRUD unauthenticated | **FIXED, verified** (auth and tenancy only; clinical workflow is Stage C) |
| BUG-007 cross-lab reads by receipt | **FIXED, verified** |
| BUG-008 inventory shared | **FIXED, verified** |
| BUG-009 dashboard public and cross-lab | **FIXED, verified** |
| BUG-010 test master anonymous and shared | **FIXED, verified** |
| BUG-014 self-registration PHI anonymous | **FIXED, verified** |
| BUG-001, BUG-049 | PARTIALLY FIXED (owner actions pending) |
| BUG-011 | OPEN (Stage D) |
| BUG-012, BUG-013 | OPEN (Stage C) |
| **BUG-051 (new)** | OPEN: deployment blocker |

P1 items fixed in Stage B: BUG-018 (manual approval and suspension), BUG-020 (expiry enforced everywhere). Partial: BUG-022, 029, 031, 032. BUG-034 FIXED in the closure.

## 4. What Stage B changed (summary)

1. **Default-deny API.** `authGate` + `policy.js` on `/api`:
   - Explicit public allowlist of 12 endpoints.
   - JWT plus DB re-check of the user on every request.
   - Lab must be active, approved and subscribed (renewal and account endpoints exempt).
   - SuperAdmin limited to platform areas.
   - Module gating: the hospital module is off by default.
   - Role rules for master data, counters, audit logs, destructive deletes and result entry.
   - Existing per-user page grants are honoured, so custom roles keep the access a LabAdmin gave them.
   - 19 maintenance and debug endpoints disabled.
2. **Tenant isolation everywhere.** Mongoose plugin on 28 models and a wrapper for raw driver access. The tenant comes only from the authenticated DB user. Per-lab numbering and unique indexes.
3. **Lab lifecycle.** Pending registration, approval that starts the trial, rejection, suspension, reactivation, module configuration; all audited.
4. **Self-registration.** MongoDB, lab-scoped, validated, de-duplicated, rate limited; the legacy file is left untouched.
5. **Uploads.** Images only, size-limited, random names, `nosniff`.
6. **Frontend (minimal).** Module guard and sidebar filtering. No UI redesign.

## 5. Behaviour changes to communicate before any deployment

- New labs no longer start a trial at registration; they wait for SuperAdmin approval.
- Pathology-only labs no longer see Appointments or OPD functions. Enable them per lab with `PUT /api/lab-management/labs/:id/modules`.
- Non-admin roles can no longer delete patients, invoices, registrations or reports, or edit master data, unless a LabAdmin grants the matching setup page.
- 19 maintenance URLs now return 410.
- Invalid or expired tokens return 401 everywhere, which triggers logout in the UI.
- Each lab has its own receipt, patient and report numbering.
- Uploads accept JPG, PNG, WEBP and GIF only (max 2 MB). SVG is no longer accepted.
- Uploaded images (doctor photos, profile pictures) are visible only to signed-in users of the owning lab; direct links no longer work for anyone else or after logout.
- Only LabAdmin/Admin can delete anything in a lab, including inventory items and master data, regardless of page grants.

## 6. Environment observation

The shell environment of this development session has `NODE_TLS_REJECT_UNAUTHORIZED=0` set, which `ng build` reported. It is not in the repository or in the Windows user/machine variables. The backend now neutralises it, and refuses to start in production if it is set (BUG-057). `ng build` and other Node tools on this machine still run with it. It disables TLS certificate verification for every Node process started from it. If the production server's environment has it too, outbound SMTP and payment calls would accept forged certificates. This is not repository code; please check the server's environment.

## 7. Remaining security risks

See `REMAINING_ISSUES.md`. In short:
- **BUG-051** must be solved before deployment.
- Rate limits are in-memory.
- `User` and `Lab` rely on handler-level filtering.
- Clinical verification (Stage C) and payment verification (Stage D) are open.
- The JWT is stored in `localStorage` (Phase 3).
- Credentials remain in git history (owner action).

## 8. How to reproduce

```bash
P2_DBPATH=<temp dir outside repo> bash audit/phase-2/harness/start-mongo.sh &   # then rs.initiate once
PLAYWRIGHT_DIR=<dir containing node_modules/playwright> bash audit/phase-2/harness/run-stageB.sh
node audit/phase-2/tools/build-stageB-matrix.js && node audit/phase-2/tools/build-tracker.js && node audit/phase-2/tools/build-test-cases.js
```

## 9. Next stage (needs your approval)

**Stage C: clinical safety and report integrity:**
- Report lifecycle with role-gated verification and release.
- Remove the unconditional "Electronically Verified" stamp.
- "Not Evaluated" when no reference range exists.
- Remove the invented fallback ranges.
- Author from `req.user`.

Separately, decide whether to plan the BUG-051 migration now (Stage E work could be pulled forward), because it gates any deployment of Stage B.
