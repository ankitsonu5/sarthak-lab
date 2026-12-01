# Changed Files: Phase 2

Stage A is committed (`744d84d`, see `EMERGENCY_SECURITY_FIXES.md`). `back-end/security/context.js` and `tenantPlugin.js` were committed in `6fbb78b` as the Stage B foundation.

**Every Stage B change below is uncommitted**, waiting for review. Phase 1 audit files are unchanged.

## Stage B: application code

### New files

| File | Purpose |
|---|---|
| `back-end/security/authGate.js` | Global default-deny API gate. JWT plus a DB check that the user is active; lab active/approval/subscription checks; SuperAdmin restriction; module and role rules; tenant security context. |
| `back-end/security/policy.js` | Single policy table: public allowlist, disabled maintenance endpoints, SuperAdmin platform areas, status and subscription exemptions, module rules, role rules (with `allowedRoutes` page grants). |
| `back-end/security/tenantCollection.js` | Tenant scoping for raw MongoDB driver access (`reports` and other raw lookups). |
| `back-end/security/upload.js` | Image-only uploads (BUG-034): MIME and extension whitelist, size limit, server-chosen file names, data-URL validator. |
| `back-end/models/SelfRegistration.js` | MongoDB storage for public self-registrations (BUG-029/014). |
| `back-end/utils/default-category-heads.js` | Default billing category heads, seeded per lab at approval (BUG-053). |
| `src/app/core/guards/module.guard.ts` | Frontend module gating (hides and guards the hospital module; inventory configurable). |

### Modified files

| File | Change |
|---|---|
| `minimal-server.js` | Mounts `authGate` on `/api`. Upload static files get `nosniff`, deny dotfiles, and non-images are served as attachments. Error handler maps tenant and upload errors. JSON 404 for unknown `/api` routes. |
| 26 model files, from `Appointment.js` to `Unit.js` | `schema.plugin(tenantPlugin, {mode})`: `tenant` for 24, `hybrid` for `Unit` and `TestCategory`. |
| `back-end/models/Lab.js` | `approvalStatus` adds `suspended`; adds `suspendedAt/By/Reason` and `enabledModules`. |
| `back-end/models/AuditLog.js` | Action enum extended (APPROVE, REJECT, SUSPEND, REACTIVATE, MODULES, plus reserved values for Stages C and D). |
| `back-end/utils/audit.js` | `recordLabAudit()` for platform actions on a lab. |
| `back-end/routes/labManagement.js` | Registration is pending (manual approval) and rate limited. Approval starts the trial, seeds defaults and is audited. Rejection is audited. New `suspend`, `reactivate` and `modules` endpoints. Lab-profile statistics filtered by lab (previously counted every lab). |
| `back-end/routes/auth.js` | Login refuses suspended or deactivated labs and returns `lab.enabledModules`. Profile picture upload restricted to images. Duplicate-key message names the real field. |
| `back-end/routes/selfRegistration.js` | Rewritten: MongoDB storage, accepting labs only, validation, duplicate prevention, rate limit, lab-scoped staff reads, status endpoint. |
| `back-end/routes/pathologyReports.js` | `REPORTS_DB_NAME` (default unchanged); all access through the tenant wrapper; `labId` indexes. |
| `back-end/routes/pathologyInvoice.js`, `pathologyRegistration.js` | Raw `reports` lookups are tenant-scoped. |
| `back-end/services/counter-service.js` | Counter sync scans only the caller lab's documents. |
| `back-end/routes/doctors.js` | Image upload restricted (SVG removed). Legacy `Admin`-only check on update/delete/toggle replaced by the gate rule (LabAdmin could not edit doctors). Duplicate-key message fixed. |
| `back-end/routes/categoryHeads.js` | Retry on per-lab `categoryId` collision; duplicate-key message fixed. |
| `back-end/routes/inventory.js` | `consume` checks the item exists in the caller lab. |
| `back-end/routes/lab-settings.js` | Logo and signature data URLs must be raster images. |
| `back-end/routes/patients.js`, `pathologyMaster.js` | Duplicate-key messages name the real field (not `labId`). |
| `src/app/app-routing-module.ts` | `ModuleGuard` on `/appointments` (hospital) and `/inventory`. |
| `src/app/core/sidebar/sidebar.ts` | Hides menu items of modules not enabled for the lab. |

Not modified: `.env`, production configuration, Phase 1 audit files, and `back-end/database/self-registrations.json` (SHA-256 verified unchanged).

## Stage B closure (second pass)

| File | Change |
|---|---|
| `back-end/scripts/migrate-tenant-labid.js` (new) | BUG-051 backfill and index migration: dry run, journaled apply, rollback, remote refusal |
| `back-end/security/media.js` (new) | Private `/uploads`: media-session cookie or Bearer, per-lab ownership check, `no-store`, `nosniff`, traversal protection |
| `minimal-server.js` | `/uploads` served only through `mediaGate` (static serving removed) |
| `back-end/routes/auth.js` | Media cookie at login; `POST /logout`; profile-picture role check before the file is stored |
| `back-end/security/config.js`, `.env.example` | TLS verification enforcement (BUG-057); documented `ALLOW_INSECURE_TLS`, `LAB_TRIAL_DAYS`, `UPLOAD_MAX_IMAGE_BYTES` |
| `back-end/security/policy.js` | All lab-area DELETEs admin-only; `logout` public |
| `back-end/models/CategoryHead.js` | `findByCategory` (BUG-050) |
| `src/app/app-routing-module.ts` | ModuleGuard on reception, billing, cash-receipt and reporting (BUG-052) |
| `src/app/core/services/auth.ts` | Logout calls `POST /api/auth/logout` (clears the media cookie) |
| `audit/phase-2/harness/tests/stageB-migration.js`, `BUG-051_MIGRATION_RUNBOOK.md`, `tools/update-stageB-closure.js` (new) | Migration tests, runbook, tracker update |

## Stage B: audit, harness and tooling (new)

| Path | Content |
|---|---|
| `audit/phase-2/harness/start-mongo.sh` | Disposable mongod on `:27018` (data directory outside the repository). |
| `audit/phase-2/harness/run-stageB.sh` | Full fresh-DB run: drop test DBs, bootstrap SuperAdmin, inventory, Stage A, all Stage B suites, restart check, browser regression. |
| `audit/phase-2/harness/fixtures-states.js` | Labs in pending, rejected, suspended and expired states. |
| `audit/phase-2/harness/tests/stageB-{plugin,gate,tenant,misc,lifecycle,selfreg}.js` | Test suites. |
| `audit/phase-2/harness/ui/stageB-ui.js` | Browser crawl and end-to-end workflow (Playwright, run from outside the repository). |
| `audit/phase-2/tools/endpoint-inventory.js` | Runtime route introspection. |
| `audit/phase-2/tools/build-stageB-matrix.js`, `update-stageB-status.js` | Report generators. |
| `audit/phase-2/evidence/*`, `audit/phase-2/screenshots/B-*` | Results and screenshots. |
| `audit/phase-2/*.md`, `*.csv` | Stage B reports and trackers. |

The build output `back-end/dist/` is git-ignored and was created by the frontend build for browser testing.
