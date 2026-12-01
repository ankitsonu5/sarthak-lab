// Phase 2 Stages C, D, E (rehearsal), F (functional) and UI redesign: status.json / tracker.json updates.
// Run after update-stageB-closure.js, then build-tracker.js.
const fs = require('fs');
const path = require('path');
const S = path.join(__dirname, 'status.json');
const TR = path.join(__dirname, 'tracker.json');
const status = JSON.parse(fs.readFileSync(S, 'utf8'));
const tracker = JSON.parse(fs.readFileSync(TR, 'utf8'));
const FE = 'frontend/src/app/';
const set = (id, v) => { status[id] = { ...(status[id] || {}), ...v }; };

// ---- Stage C: clinical safety ----
set('BUG-012', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageC C-R-01, C-V-01..04, C-A-01..03, C-G-01..02; UI-D-04', files: 'backend/services/reportWorkflow.js; routes/pathologyReports.js (POST/PUT, POST /:id/verify); security/policy.js; ' + FE + 'pathology/print/*, all-reports/*', notes: 'Lifecycle Pending Verification -> Verified. Verify = LabAdmin/Admin/Pathologist or the explicit "Report verification" page grant (technicians cannot verify). Verifier, time, comment, history and audit stored; a clinical edit re-opens a verified report (previous verification kept). Print: "Verified by <name> <time>" + signature only when verified; otherwise a PRELIMINARY banner and no signature. Status is loaded from the saved report, never from navigation state.' });
set('BUG-013', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageC C-U-01..03, C-R-01..03, C-LG-01', files: 'backend/services/referenceRanges.js', notes: 'Flags computed on the server only from lab-configured ranges (sex + age must match; no fallback band); no range => not evaluated and no range printed; ambiguous configuration => not evaluated. Legacy reports re-evaluated on verification.' });
set('BUG-023', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageC C-R-01, C-A-01', files: 'routes/pathologyReports.js', notes: 'createdBy/createdById, lastEditedBy and verifiedBy come from the authenticated user; client values ignored.' });
set('BUG-038', { status: 'FIXED', verification: 'RUNTIME+STATIC', evidence: 'stageC C-R-03', files: FE + 'pathology/test-report/test-report.component.ts; backend/routes/pathologyReports.js', notes: 'Removed: pre-filled demo CBC, hardcoded CBC/lipid parameter + range fallbacks (frontend and GET /:id), invented "critical" thresholds (x0.5 / x2), out-of-age and opposite-sex range fallbacks, "normal" default when the range cannot be parsed.' });
set('BUG-043', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageC C-L-01', files: 'routes/pathologyReports.js', notes: 'invoiceRef taken only from the invoice found by receipt number.' });
set('BUG-039', { status: 'OPEN', notes: 'No configurable critical values. Not invented: needs lab-configured critical limits (owner/pathologist decision + feature).' });

// ---- Stage D: payments / billing ----
set('BUG-011', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageD D-01..06, D-11, D-12', files: 'backend/routes/payments.js; models/Payment.js; services/billing.js', notes: 'No demo mode. Plan activated only after HMAC signature (timing-safe) or signed webhook; amount computed on server; Payment ledger; idempotent apply; mock gateway refused in production; placeholder keys = not configured (503).' });
set('BUG-021', { status: 'FIXED', verification: 'RUNTIME', evidence: 'stageD D-02, D-09, D-10', files: 'backend/routes/payments.js', notes: 'Lab from req.user.labId; LabAdmin/Admin only; history per lab. Real Razorpay keys + RAZORPAY_WEBHOOK_SECRET must be configured by the owner (no live payment executed).' });

// ---- Stage E ----
set('BUG-019', { status: 'FIXED', verification: 'RUNTIME', evidence: 'full regression (lab registration in every suite); stageE R-08', files: 'routes/labManagement.js', notes: 'Lab + admin created in one transaction; admin phone pre-checked; lab code collision probing; 409 with the conflicting field instead of 500.' });
set('BUG-051', { status: 'OPEN', verification: 'RUNTIME (synthetic rehearsal)', evidence: 'stageE-rehearsal R-00..R-08; stageB-migration M-01..M-11; BUG-051_MIGRATION_RUNBOOK.md', files: 'backend/scripts/migrate-tenant-labid.js', notes: 'PRODUCTION DEPLOYMENT BLOCKER (kept OPEN by instruction). Full rehearsal on production-shaped synthetic data passed: blocker reproduced, dry run no-op, apply, every workflow on migrated data, rollback after app usage, re-apply, second lab. Rehearsal found and fixed 2 script defects (BUG-064).' });

// ---- functional / Stage F ----
set('BUG-025', { status: 'FIXED', verification: 'STATIC+BUILD', evidence: 'grep SHALYA/SHEKHAR/CHIKITSA; prod build', files: FE + 'cash-receipt/pathology-detail-form/*, edit-record/*', notes: 'Hardcoded doctor/department and fake fallback doctors removed.' });
set('BUG-026', { status: 'FIXED', verification: 'STATIC+BUILD', evidence: 'prod build', files: FE + 'reception/patient-registration/*', notes: 'No default gender; required with visible message.' });
set('BUG-027', { status: 'FIXED', verification: 'RUNTIME(API)+STATIC', evidence: 'routes/patients.js register', files: 'backend/routes/patients.js; ' + FE + 'reception/patient-registration/*, reception/patient.service.ts', notes: 'Same lab + same name + same mobile => 409 DUPLICATE_PATIENT; UI asks to confirm and can re-send with confirmDuplicate.' });
set('BUG-035', { status: 'PARTIALLY FIXED', verification: 'STATIC+BUILD', evidence: 'shared/utils/escape-html.ts', files: FE + 'shared/utils/escape-html.ts and 8 components/services', notes: 'Print-window HTML now escapes every data value. JWT still in localStorage (Phase 3 design change).' });
set('BUG-036', { status: 'FIXED', verification: 'RUNTIME+STATIC', evidence: 'security/logRedaction.js; 27 body dumps removed; main.ts console silencing in prod', files: 'backend/security/logRedaction.js, minimal-server.js, routes/*; ' + FE + '../main.ts', notes: 'Objects redacted from all console output (LOG_VERBOSE_PHI refused in production).' });
set('BUG-037', { status: 'FIXED', verification: 'STATIC+BUILD', evidence: 'core/services/session-cleanup.ts', files: FE + 'core/services/session-cleanup.ts, auth.ts, interceptors/cache.interceptor.ts', notes: 'Response cache + local/session storage cleared on logout, forced sign-out and new login (remembered email kept). Dashboard API excluded from cache.' });
set('BUG-040', { status: 'FIXED', verification: 'STATIC+BUILD', evidence: 'cash receipt page load makes no writes', files: FE + 'cash-receipt/*', notes: 'No seeding writes on page load. Behaviour change: new labs create billing categories in Setup.' });
set('BUG-041', { status: 'FIXED', verification: 'STATIC+BUILD', files: FE + 'reception/search-patient/search-patient.ts', notes: 'Viewing no longer consumes counters.' });
set('BUG-042', { status: 'FIXED', verification: 'STATIC+BUILD', files: FE + 'auth/login/login.ts', notes: 'Error message shown and spinner reset on failed login.' });
set('BUG-044', { status: 'PARTIALLY FIXED', files: FE + 'setup/pathology/pathology-routing.module.ts', notes: 'Dead routes removed; nothing links to them.' });
set('BUG-046', { status: 'PARTIALLY FIXED', files: 'backend/routes/patients.js', notes: 'Patient delete now archived to DeletedRecord (like invoices). Money still stored as Number/String (schema migration not done). Counter number re-use after deleting the latest record is existing behaviour: owner decision.' });
set('BUG-032', { status: 'PARTIALLY FIXED', notes: (status['BUG-032'] && status['BUG-032'].notes || '') + ' Stage C: RoleGuard now honours page grants (custom roles can open granted pages), verification has its own grant.' });

const NEW = [
  ['BUG-058', 'P0', 'Tenant isolation', 'Aggregation $lookup/$unionWith sub-pipelines were not tenant-scoped (receipt numbers restart per lab => cross-lab joins incl. patient object)', 'FIXED', 'stageC C-T-01', 'security/tenantCollection.js, tenantPlugin.js', 'Latent in production only because lookups hit the separate reports DB; any consolidation would have exposed it. Sub-pipelines now scoped; $graphLookup/$merge/$out refused.'],
  ['BUG-059', 'P1', 'Clinical reports', 'Report router looked up test definitions, invoices, registrations, patients in the REPORTS database (production default hospital_management) where they do not exist', 'FIXED', 'stageC C-R-01..02, C-L-01', 'routes/pathologyReports.js', 'Linked data now read from the main DB; reports + report counters stay in the reports DB (numbering preserved). Startup no longer creates indexes in the main DB.'],
  ['BUG-060', 'P1', 'Clinical reports', 'Print never highlighted abnormal results (case mismatch High vs high) and showed demo patient/doctor data when opened without a report', 'FIXED', 'stageC + UI', FE + 'pathology/print/*', 'H/L/* flags printed with legend; demo data removed.'],
  ['BUG-061', 'P2', 'Clinical reports', 'Report PUT re-enrichment always failed (assignment to const) and the client could set server-owned fields via PUT', 'FIXED', 'stageC C-A-01', 'routes/pathologyReports.js', ''],
  ['BUG-062', 'P1', 'Billing', 'Plan discount shown but never charged; Lab.subscriptionPlan enum blocked activation of SuperAdmin-created plans after payment', 'FIXED', 'stageD D-08, D-14', 'services/billing.js; models/Lab.js; ' + FE + 'pathology/my-subscription/*', 'Displayed price == charged price (server function). Discount application rule needs owner confirmation.'],
  ['BUG-063', 'P1', 'Migration', 'BUG-051 script: a legacy index shared by two models was dropped twice => apply aborted half-way with no rollbackable runId', 'FIXED', 'stageE R-03, R-06', 'scripts/migrate-tenant-labid.js', 'Drops idempotent; run record written first; failed runs marked and rollbackable.'],
  ['BUG-064', 'P2', 'Reports', 'All Reports date-range filter returned nothing for a single day and shifted IST records (UTC midnight, no end-of-day)', 'FIXED', 'API check (33 reports today)', 'routes/pathologyReports.js', ''],
  ['BUG-065', 'P2', 'Dashboard', 'Lab dashboard showed fabricated calendar events, random % changes, and counted only invoices whose test category is literally "PATHOLOGY"', 'FIXED', 'UI-D-01..08', 'routes/dashboard.js (lab-summary); ' + FE + 'pathology/pathology-dashboard/*', 'Rebuilt on real tenant-scoped figures with period filter.'],
  ['BUG-066', 'P2', 'Permissions', 'RoleGuard ignored page grants: custom roles were sent to /unauthorized for pages the LabAdmin granted', 'FIXED', 'C-G-01; UI', FE + 'core/guards/role.guard.ts', ''],
];
for (const [id, sev, module, title, st, ev, files, notes] of NEW) {
  if (!tracker.some((x) => x.id === id)) tracker.push({ id, sev, module, title, class: 'Found in Phase 2 C-F', stage: 'C-F', scope: title, expected: '', actual: '', source: files });
  status[id] = { status: st, verification: 'RUNTIME', evidence: ev, files, notes };
}
fs.writeFileSync(S, JSON.stringify(status, null, 1));
fs.writeFileSync(TR, JSON.stringify(tracker, null, 1));
console.log('updated; tracker items', tracker.length);
