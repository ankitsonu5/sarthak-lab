# BUG-051: Tenant Backfill and Index Migration Runbook

**Status: script prepared and tested on synthetic local data only. It has NOT been run against any real database. BUG-051 stays OPEN as a production deployment blocker until the real migration is approved, executed and verified.**

## Why it is needed

The Stage B tenant plugin hides every record without a `labId` (fail-closed). Production data created before Stage B has no `labId`, so after deployment it would be invisible to every laboratory. The legacy global unique indexes (e.g. `patients.patientId_1`) also block per-lab numbering once a second lab creates records.

## Script

`back-end/scripts/migrate-tenant-labid.js`, run on the server, not over HTTP. Environment: `MONGODB_URI`, `REPORTS_DB_NAME`.

| Mode | Command | Writes? |
|---|---|---|
| Dry run (default) | `node back-end/scripts/migrate-tenant-labid.js --lab <LABCODE> --report dryrun.json` | No |
| Apply | `… --lab <LABCODE> [--drop-legacy-indexes] [--hybrid lab\|global] --apply --confirm --report apply.json` | Yes, journaled |
| Rollback | `… --rollback <runId>` | Undoes exactly that run |

**Ownership rules.** A record whose `createdBy` / `userId` / `registeredBy` / `updatedBy` / `enteredBy` field references a user goes to that user's lab. Otherwise it goes to the `--lab` default, if one is given. Otherwise it is left untouched and reported as UNASSIGNED; the script never guesses. Units and test categories follow `--hybrid` (`lab` by default, or `global` = platform vocabulary).

**Indexes.** The script creates the per-lab unique indexes the models declare. With `--drop-legacy-indexes` it drops the matching legacy global unique indexes. A collection with duplicate keys within one lab is reported and its index step is skipped; its documents are still assigned.

**Safety.**
- Remote URIs are refused unless both `--allow-remote` and `--i-have-a-verified-backup` are given.
- `--apply` requires `--confirm`.
- Every change (document `labId`, index created, index dropped, collection created) is journaled in `_tenant_migration_journal` under a `runId`.
- Apply is idempotent.
- Rollback recreates dropped legacy indexes **first**, so if newer data conflicts with them it stops before changing any document. It then unsets only the `labId` values the run set, drops the indexes the run created, and removes collections the run created if they are still empty.

## Verification on synthetic data (`audit/phase-2/harness/tests/stageB-migration.js`)

The suite uses separate local DBs `lab_p2_migr` / `lab_p2_migr_reports`, seeded with legacy-shaped synthetic data: 2 labs, 4 patients (one with `createdBy` pointing to a Lab 2 user), a legacy unique `patientId_1` index, 2 category heads sharing a `categoryId` (a deliberate conflict), 1 unit, 1 counter and 2 reports.

| ID | Check | Result |
|---|---|---|
| M-01 | Non-local URI refused | see `evidence/results-stageB-migration.json` |
| M-02 | Dry run changes nothing (full content + index hash) and reports 10 orphans, 1 inferred, 9 to the default lab, 1 conflict, 1 legacy index | |
| M-03 | Without `--lab`, 9 records reported UNASSIGNED, nothing guessed | |
| M-04 | `--apply` without `--confirm` refused | |
| M-05 | Apply: inferred record → Lab 2, others → Lab 1, reports DB included, legacy index dropped, per-lab indexes created, conflicting collection skipped, journal written | |
| M-06 | After apply, each lab sees exactly its own patients through the tenant plugin | |
| M-07 | Second apply changes nothing | |
| M-08 | Rollback restores a state byte-identical to the original (documents + indexes); a second rollback of the same run is refused | |
| M-09 | Re-apply; a second lab can now reuse `PAT000001`; duplicates within one lab are still rejected | |
| M-10 | Rollback after newer conflicting data stops safely without changing documents | |
| M-11 | `--hybrid global` keeps vocabulary platform-wide | |

## Production procedure (to be approved; not executed)

1. **Decide.** Confirm which lab owns legacy data. With one existing lab, use `--lab <its code>`. With several, records without a user reference need a manual mapping first.
2. **Freeze.** Schedule a maintenance window and stop the application. Mongoose builds schema indexes at startup, and those builds are not part of the journal.
3. **Back up.** Run `mongodump` of the main DB **and** the reports DB (`hospital_management`), then restore it to a scratch instance to verify the backup.
4. **Dry run.** Run against the scratch restore first, then against production with `--allow-remote --i-have-a-verified-backup`. Review UNASSIGNED records, conflicts and legacy indexes, and resolve conflicts (e.g. duplicate `categoryId`).
5. **Apply.** Run with `--apply --confirm` (and `--drop-legacy-indexes` once the per-lab numbering is wanted). Keep `apply.json` and the `runId`.
6. **Verify.** Count documents without `labId` per collection (expect 0 except intentional global vocabulary); log in as each lab and check patients, invoices, reports and test master; run the Stage B regression against a restored copy.
7. **Rollback if needed.** Run `--rollback <runId>`, or restore the backup.

The Stage B deployment depends on this migration; deploying the code without it hides existing data.
