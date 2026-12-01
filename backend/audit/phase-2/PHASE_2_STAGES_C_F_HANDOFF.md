# Phase 2 — Stages C to F, UI redesign: handoff

Branch `phase-2/security-stabilization`. **Nothing was committed by Claude, pushed or deployed.** Production data was not touched, and no live payment was made. All tests use synthetic data on the disposable local DB (127.0.0.1:27018). Note: the owner made commit `b4713ef "added"` during this session; it contains part of this work in progress.

Full regression: `bash backend/audit/phase-2/harness/run-all.sh` (Stages A–E + browser + dashboard). Evidence is in `evidence/results-*.json`; before/after screenshots are in `screenshots/ui/before|after/`.

## Results (fresh database)
| Suite | Result |
|---|---|
| Stage A security | 27/27 PASS |
| Stage B (plugin, gate, tenant, misc, lifecycle, self-reg, migration) | 122/122 PASS |
| Stage C clinical safety (`stageC-clinical`) | 19/19 PASS |
| Stage D payments (`stageD-payments`) | 14/14 PASS (standalone run) |
| BUG-051 rehearsal (`stageE-rehearsal`) | 10/10 PASS (standalone run) |
| Dashboard UI (`ui/dashboard-ui.js`) | 8/8 PASS (standalone run) |
| Frontend production build | PASS |

## What changed
- **Stage C:** server-authoritative reference ranges (`services/referenceRanges.js`) with no invented clinical rules. The verification workflow (`services/reportWorkflow.js`, `POST /api/pathology-reports/:id/verify`), a Verification Queue page and a "Report verification" permission grant were added. The print now states the verifier and the time, or shows a PRELIMINARY banner. Demo clinical data, fallback ranges and the made-up "critical" rule were removed.
- **Stage D:** real payment verification (signature or webhook), server-side pricing, a `Payment` ledger and idempotent subscription extension. Demo mode is gone.
- **Stage E:** atomic lab registration. The BUG-051 script was hardened after the rehearsal found 2 defects.
- **Security:** `$lookup` tenant leak fixed (BUG-058). Patient data is redacted from logs.
- **Functional:** BUG-025/026/027/035/037/040/041/042/044/046 (see tracker), the All Reports date filter (BUG-064) and the report linkage DB bug (BUG-059).
- **UI:** a design-system layer (`frontend/src/lis-theme.css`), a light sidebar, compact headers, tables, forms and status chips. The lab dashboard was rebuilt on real data (`GET /api/dashboard/lab-summary`) with a period filter, 5 KPIs, a chart, a calendar, tables and report shortcuts. Hospital terminology is hidden for pathology-only labs.

## Remaining blockers / owner decisions
1. **BUG-051 (P0, OPEN):** the production labId migration needs approval, a verified backup, then execution and verification (runbook).
2. **BUG-001/049:** rotate credentials and purge git history (owner).
3. **Payments:** configure real Razorpay keys and `RAZORPAY_WEBHOOK_SECRET`; confirm the discount rule and the no-proration plan switch.
4. **Clinical sign-off:** a pathologist should confirm the boundary rule (inclusive range), text-result matching, and who gets verification rights (the built-in "Pathology" role cannot verify by default).
5. **BUG-039:** critical values need lab-configured limits (not implemented; never invented).
6. **BUG-030:** HTTPS and domain. JWT in localStorage remains (Phase 3).
7. Behaviour changes to communicate: reports print as PRELIMINARY until verified; cash receipt no longer auto-creates categories; patient IDs and lab numbers are still reused when the latest record is deleted (existing behaviour, owner decision).
8. UI: the theme covers all pages, but only the dashboard, All Reports and patient registration were rebuilt. The other ~75 pages received only the shared styling, not a per-page review.

## Launch readiness
**NO-GO for production/commercial launch until BUG-051 is migrated and verified and the credentials are rotated.** Code-level P0s for clinical safety, payments and tenant isolation are fixed and verified on synthetic data.
