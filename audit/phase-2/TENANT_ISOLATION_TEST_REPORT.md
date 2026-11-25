# Tenant Isolation Test Report (Stage B)

## Design under test

| Layer | Mechanism | File |
|---|---|---|
| Request context | `authGate` validates the JWT, reloads the user from the DB, loads the lab, then runs the rest of the request inside an `AsyncLocalStorage` context `{userId, role, labId, isSuperAdmin}`. The lab comes **only from the DB user record**, never from the token payload or the request. | `back-end/security/authGate.js`, `context.js` |
| Mongoose | `tenantPlugin` on **28 models**: 26 `tenant` + 2 `hybrid` (Unit, TestCategory). Adds `{labId}` to every find, count, distinct, update, delete and replace. Prefixes every aggregate with `$match`. Stamps `labId` on create, insertMany, bulkWrite and upsert. Strips `labId` from updates. Rewrites global unique indexes to `{labId, …}`. **Fails closed** when there is no context. SuperAdmin may only `countDocuments`. | `back-end/security/tenantPlugin.js`, `models/*.js` |
| Raw driver | `wrapDb` / `tenantRawCollection` apply the same rules to native `db.collection()` access: the `reports` collection, raw lookups in the invoice and registration routes, and counter sync. | `back-end/security/tenantCollection.js` |
| Platform models | `Lab`, `User` and `SubscriptionPlan` are not plugin-scoped. Their handlers filter explicitly: user management is restricted to the caller's lab (Stage A), and SuperAdmin lab statistics are now filtered by `labId`. | `routes/auth.js`, `routes/labManagement.js` |
| Trusted server tasks | `runAsLab(labId, fn)` (public self-registration, default seeding) and `runAsSystem(fn)` (platform audit records). | `security/context.js` |

The existing route middleware (`authenticateToken`, `multiTenantMiddleware`) still runs. It no longer decides tenancy: it injects `req.body.labId`, which the plugin overrides.

## Results: final clean run on a freshly dropped DB

| Suite | Scope | Executed | PASS | FAIL | PARTIAL |
|---|---|---|---|---|---|
| `stageB-plugin` (DB level) | 22 operation tests + 28 per-model tests | 50 | 50 | 0 | 0 |
| `stageB-tenant` (API level) | Lab A / Lab B datasets, reads, writes, lists, concurrency | 13 | 13 | 0 | 0 |
| `stageB-gate` B-G-03 | SuperAdmin denied on every lab endpoint | (in gate suite) | PASS | | |

### Database-level operation coverage (`results-stageB-plugin.json`)

| Operation | Test | Result |
|---|---|---|
| No security context → every operation fails | P-01 | `TENANT_CONTEXT_MISSING` ×8 |
| create; client-supplied foreign `labId` overridden | P-02 | stored in the caller lab |
| find / findOne / findById / exists / distinct / countDocuments | P-03 | own lab only; a filter `{labId: B}` returns only Lab A records (override, not a leak) |
| updateOne / updateMany / findByIdAndUpdate; `labId` cannot be changed | P-04 | 0 cross-lab matches; `labId` kept |
| upsert (with a foreign `labId` in the filter) | P-05 | inserted in the caller lab |
| per-lab counters | P-06 | A=1,2 / B=1 |
| `doc.save()` of another lab's document | P-07 | `TENANT_WRITE_DENIED` |
| deleteOne / deleteMany / findByIdAndDelete | P-08 | 0 deleted |
| aggregate (including `$match {labId: B}`) | P-09 | own data only; foreign match returns `[]` |
| insertMany | P-10 | all stamped with the caller lab |
| bulkWrite (insert / update / delete mix) | P-11 | inserts stamped; 0 foreign modified or deleted |
| populate of a cross-tenant reference | P-12 | resolves to `null`; own reference populates |
| replaceOne / findOneAndReplace | P-13 | cannot target the other lab; `labId` kept |
| SuperAdmin | P-14 | count allowed; find, findOne, create, update, delete and aggregate denied |
| estimatedDocumentCount (would be unscoped) | P-15 | refused in a tenant context |
| hybrid master data (Units, TestCategories) | P-16 | lab sees global + own; cannot modify global; cannot see the other lab's |
| 40 interleaved concurrent contexts | P-17 | 0 mixed |
| raw driver wrapper (find, count, aggregate, insert, update, delete, relabel) | P-18 | scoped; no context fails |
| raw wrapper over the top-level `mongodb` v7 driver (reports path) | P-21 | scoped, serialises correctly |
| `runAsLab` trusted task | P-19 | scoped to the given lab |
| per-lab unique indexes | P-20 | same key allowed in two labs; duplicate within one lab rejected |
| **every model** (P-M-*, 28 models) | | see `TENANT_MODEL_COVERAGE.csv`: 28/28 PASS |

### API-level results with real data (`results-stageB-tenant.json`)

| ID | Check | Result |
|---|---|---|
| B-T-00 | Datasets for Lab A and Lab B created through the API: patient, department, doctor, test category, test definition, category head, service head, prefix, inventory item, invoice, sample registration, report. Every record stamped with the creating lab in the DB. | 24/24 correct. Room creation was refused with `MODULE_DISABLED` (hospital module, pathology-only lab). |
| B-T-01 | Per-lab numbering | both labs start at receipt 1 and `PAT000001`; Lab B owns a receipt number Lab A lacks, which is used for the IDOR tests |
| B-T-02 | Control: Lab A reads its own records through the same 14 endpoints | 14 × 200 |
| B-T-03 | Lab A requests 14 kinds of Lab B record by id, receipt number or registration number | patient, invoice, registration, report, test definition, doctor, department and category head → 404. Lookups that answer existence return `exists:false` / `linked:false`. "Patient by registration no" returns Lab A's own patient with the same per-lab number. Detection is case-insensitive on Lab B's synthetic marker and on every Lab B record `_id` and `labId`: **0 leaks.** |
| B-T-04 | 30 list, search, dashboard, MIS/export, counter, audit-log, staff and report-count endpoints as Lab A | 0 leaks; 0 × 5xx |
| B-T-05 | Dashboard totals per lab equal per-lab DB counts | A=1 (db 1), B=1 (db 1), all labs=2 |
| B-T-06 | 17 cross-lab updates and deletes (patient, invoice, print flag, cash-edit, report, test definition, inventory item, batch, consume, doctor; deletes of patient, invoice, registration, report, test definition, item, doctor) | Lab B DB documents byte-identical before and after; 0 batches added |
| B-T-07 | Request bodies with `labId: <Lab B>` (patient, inventory, report) | all stored in Lab A |
| B-T-08 | Cross-tenant references (batch on a Lab B item; registration for a receipt Lab A doesn't have) | 404; registration stored in Lab A only |
| B-T-09 | Staff list, custom roles, lab settings | Lab A sees only Lab A users; a role created by Lab A is invisible to Lab B; Lab B's settings never show Lab A |
| B-T-10 | 30 concurrent HTTP requests alternating Lab A / Lab B | 0 mixed responses |
| B-T-12 | LabAdmin edits own doctor; consume on a Lab B item | 200; 404; Technician 403 |
| B-T-11 | Uploaded files | anonymous 401; per-lab ownership verified in B-U-04/B-U-06 (other lab 404) |

Additional tenant-related evidence:
- **Self-registration:** B-S-07 and B-S-09.
- **Lab profile counts per lab:** B-L-10.
- **Browser:** after the UI flow, search, inventory, reports list and dashboard show only the UI lab's data (`B-ui-flow.json` steps 12, 17, 18, 19). The crawl as LabAdmin A, Technician A and Receptionist A showed no other lab's synthetic markers.

### Test-design corrections made during the work (not product changes)

- Leak detection was first a case-sensitive name match. The patient model normalises names, so that could miss a leak. It was replaced with case-insensitive markers plus Lab B's record `_id`s and `labId`.
- The first "own record" control URLs were built by string replacement, which corrupted ObjectIds. They are now built per lab.
- Receipt-number IDOR tests needed Lab B to own a receipt number Lab A doesn't have, because per-lab numbering makes "1" exist in both labs.

## Remaining risks and limits (explicit)

1. **Deployment blocker (BUG-051).** Records already in the production DB have no `labId`, so after deployment they would be invisible to every lab; the plugin fails closed by design. The legacy global unique indexes (e.g. `patients.patientId_1`, invoice `receiptNumber`) also stay in place and would reject per-lab numbering for a second lab. An approved, dry-run-first backfill and index migration (Stage E) must precede any deployment.
2. **Uploads (closed).** `/uploads/*` now requires the media-session cookie or a Bearer token, and serves a file only when a record of the caller's lab references it (BUG-034 FIXED).
3. **Detached queries.** A query only carries the tenant scope if it executes inside the request context. A query object built inside a handler and executed later from a detached timer or event, outside the request, **fails closed** (`TENANT_CONTEXT_MISSING`). It cannot leak, but such code would error. Multer uploads were verified to keep the context (B-U-01).
4. **`User` and `Lab` are not plugin-scoped.** They are protected by explicit handler logic (tested in A-13/A-14, B-T-09, B-L-*). New code touching them must filter by lab explicitly.
5. **Background jobs.** No scheduled jobs exist in the backend. Maintenance scripts under `back-end/scripts` connect directly and are not tenant-scoped; they are operator tools, not reachable over HTTP. The HTTP maintenance endpoints were disabled (19 endpoints → 410).
