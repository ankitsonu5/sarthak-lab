// Stage B closure updates to status.json / tracker.json (run after update-stageB-status.js).
const fs = require('fs');
const path = require('path');
const S = path.join(__dirname, 'status.json');
const TR = path.join(__dirname, 'tracker.json');
const status = JSON.parse(fs.readFileSync(S, 'utf8'));
const tracker = JSON.parse(fs.readFileSync(TR, 'utf8'));

Object.assign(status, {
  'BUG-034': { status: 'FIXED', verification: 'RUNTIME', evidence: 'B-U-01..B-U-06, B-T-11, B-UI-FLOW 19b', files: 'back-end/security/upload.js, media.js; routes/auth.js (login cookie, /logout), doctors.js, lab-settings.js; minimal-server.js; src/app/core/services/auth.ts', notes: 'Raster images only, size limit, random names, nosniff. /uploads is no longer static: HttpOnly SameSite=Strict media cookie (path=/uploads) or Bearer required; file served only if referenced by a record of the caller lab (doctor photos) or a same-lab user (profile pictures; SuperAdmin may view user pictures). Anonymous 401, other lab/SuperAdmin doctor photos 404, traversal 404, deactivated user 401, logout clears cookie.' },
  'BUG-032': { status: 'PARTIALLY FIXED', verification: 'RUNTIME', evidence: 'B-G-06, B-R-01..B-R-03, B-A-01', files: 'back-end/security/policy.js, authGate.js', notes: 'Destructive actions verified: a custom role granted every page cannot delete any record, reset counters, read audit logs, manage users/roles/modules or suspend labs (23 actions, all 403); built-in non-admin roles likewise. All DELETEs in lab areas are LabAdmin/Admin only; page grants authorise only create/edit of master data and result entry. Full per-page permission mapping for every endpoint remains Stage F.' },
  'BUG-050': { status: 'FIXED', verification: 'RUNTIME', evidence: 'B-R-04; B-G-05 (no 5xx)', files: 'back-end/models/CategoryHead.js', notes: 'findByCategory implemented (tenant-scoped exact match on legacy category type or name); unknown type returns [] instead of 500.' },
  'BUG-051': { status: 'OPEN', verification: 'RUNTIME (synthetic only)', evidence: 'results-stageB-migration.json M-01..M-11; BUG-051_MIGRATION_RUNBOOK.md', files: 'back-end/scripts/migrate-tenant-labid.js', notes: 'PRODUCTION DEPLOYMENT BLOCKER. Migration script with dry run, journaled apply and rollback prepared and verified on synthetic local data only. Remains OPEN until the real migration is approved, executed against a verified backup and verified.' },
  'BUG-052': { status: 'FIXED', verification: 'RUNTIME', evidence: 'B-ui-crawl.json superadmin /reception/search-patient -> /unauthorized', files: 'src/app/app-routing-module.ts', notes: 'Laboratory routes (reception, billing, cash-receipt, reporting) guarded with ModuleGuard (SuperAdmin -> /unauthorized); SuperAdmin removed from cash-receipt roles.' },
});
const NEW = [{ id: 'BUG-057', sev: 'P1', module: 'Configuration / TLS', title: 'TLS certificate verification disabled via NODE_TLS_REJECT_UNAUTHORIZED=0 in the runtime environment was accepted silently', class: 'Approved for implementation', stage: 'B', scope: 'Startup refuses it in production; re-enables verification elsewhere unless ALLOW_INSECURE_TLS=true', expected: 'TLS verification always on in production', actual: 'variable set in the development session environment (not in the repository)', source: 'back-end/security/config.js' }];
for (const it of NEW) if (!tracker.some((x) => x.id === it.id)) tracker.push(it);
status['BUG-057'] = { status: 'FIXED', verification: 'RUNTIME', evidence: 'B-TLS-01', files: 'back-end/security/config.js; .env.example', notes: 'The variable was found in this development session environment (not in Windows user/machine variables, shell profiles, VS Code settings or the repository). Owner action: make sure no server or service definition sets it.' };
fs.writeFileSync(S, JSON.stringify(status, null, 1));
fs.writeFileSync(TR, JSON.stringify(tracker, null, 1));
console.log('updated; tracker items', tracker.length);
