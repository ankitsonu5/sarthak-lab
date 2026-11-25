# Remaining Issues after Stage B

Severity is the Phase 2 severity. The full list, with every original ID, is in `UPDATED_BUG_TRACKER.csv` / `IMPLEMENTATION_TRACKER.csv`.

## Release and deployment blockers (P0)

| ID | Issue | Owner of next step |
|---|---|---|
| **BUG-051** | **Stage B cannot be deployed to the existing production database yet.** The migration script (dry run / apply / rollback) is ready and tested on synthetic data only (`BUG-051_MIGRATION_RUNBOOK.md`). Records created before Stage B have no `labId`, so the tenant filter hides them from every lab (fail-closed by design). Legacy global unique indexes (e.g. `patientId`, invoice `receiptNumber`, `categoryId`) would also reject per-lab numbering once a second lab creates records. | Stage E: dry-run backfill script (assign each record to its lab; decide what to do with records whose lab cannot be determined) plus index migration. Needs owner approval before running on real data. |
| BUG-001 / BUG-049 | `.env` and PHI/DB files are still tracked and present in git history | Owner (`CREDENTIAL_ROTATION_CHECKLIST.md`) |
| BUG-011 | Fake `order_demo_` payment upgrades a plan | Stage D |
| BUG-012 | No report verification workflow; "Electronically Verified" printed unconditionally (observed again in the Stage B print step) | Stage C |
| BUG-013 | Missing reference range flagged "normal" | Stage C |

## Open P1 items, by stage

- **Stage C:** BUG-023 (report author "Current User"), BUG-038 (hardcoded clinical fallback ranges), BUG-043 (`invoiceRef` linkage).
- **Stage D:** BUG-021 (payments "Lab not found"; `GET /api/payments/history` returns 400 for lab users).
- **Stage E:** BUG-019 (non-atomic lab registration), BUG-022 (report DB consolidation; currently configurable only), BUG-029 (migration of the records already in the legacy JSON file), BUG-031 (index migration of existing DBs).
- **Stage F:** BUG-024, 025, 026, 035, 036, 037.
- **Business decision needed:** BUG-030 (production HTTPS/domain).

## Stage B items that are only partially done

| ID | Done | Not done |
|---|---|---|
| BUG-029 | New submissions go to MongoDB, lab-scoped; legacy file untouched | Migrating the file's existing records (Stage E, approval) |
| BUG-031 | Per-lab counters and per-lab unique indexes (fresh DB) | Migrating existing production indexes (BUG-051) |
| BUG-032 | Server-side role rules; page grants honoured for create/edit; every delete is admin-only (a custom role granted every page was refused all 23 destructive actions) | Mapping of every individual page permission to its endpoints |
| BUG-022 | `REPORTS_DB_NAME` configurable | Consolidating reports into the main DB (migration) |

## New findings in Stage B

| ID | Sev | Status | Note |
|---|---|---|---|
| BUG-050 | P3 | FIXED | `GET /api/category-heads/category/:type` → 500 (`findByCategory` undefined). Pre-existing at baseline; unused by the UI. |
| BUG-051 | P0 | OPEN | Deployment blocker (above). |
| BUG-052 | P3 | FIXED | SuperAdmin can open `/reception/search-patient` in the UI; the page is empty because the API denies data. Frontend guard only. |
| BUG-053 | P2 | FIXED | Default billing categories (receptionist 403 / admin id race in new labs). |
| BUG-054 | P1 | FIXED | Stage B regression found during testing: report reads returned 500 (BSON version mismatch in the raw wrapper). |
| BUG-055 | P2 | FIXED | Stage B regression found during testing: SuperAdmin shell settings call denied. |
| BUG-056 | P3 | FIXED | Self-registration stored `[object Object]`. |
| BUG-057 | P1 | FIXED | `NODE_TLS_REJECT_UNAUTHORIZED=0` was accepted silently. It is now refused in production and neutralised elsewhere. The variable is set in this development session's environment: check servers and service definitions. |

## Other observations (not new issues; existing tracker items)

- The result-entry screen calls `GET /api/pathology-invoices`, which does not exist (404). This is a pre-existing broken call, part of BUG-040.
- The cash-receipt screen still issues "ensure defaults" calls on every load. They are now harmless tenant-scoped no-ops once defaults exist (BUG-040 / TC-FLOW-18).
- The SuperAdmin UI has no buttons yet for suspend, reactivate or modules; these exist as API only.
- Rate limiting is in-memory per process. A multi-instance deployment needs a shared store.
- The backend listens on `0.0.0.0:3100` in the test environment (existing server code); the firewall decides LAN exposure.
