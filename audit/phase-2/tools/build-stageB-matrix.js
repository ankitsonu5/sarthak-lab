// Builds API_AUTHORIZATION_MATRIX.csv and TENANT_MODEL_COVERAGE.csv from:
//   evidence/endpoint-inventory.json (runtime route introspection), back-end/security/policy.js (the rules the
//   gate enforces), evidence/B-gate-matrix.json (actual HTTP results per actor) and evidence/B-model-coverage.json.
const fs = require('fs');
const path = require('path');
const DIR = path.resolve(__dirname, '..');
const ROOT = path.resolve(DIR, '../..');
const EVID = path.join(DIR, 'evidence');
const P = require(path.join(ROOT, 'back-end/security/policy'));
const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

const gate = JSON.parse(fs.readFileSync(path.join(EVID, 'B-gate-matrix.json'), 'utf8'));
const TENANT_DATA = {
  patients: 'Patient (tenant plugin)', 'pathology-invoice': 'PathologyInvoice (tenant plugin)', 'pathology-registration': 'PathologyRegistration (tenant plugin)',
  'pathology-reports': 'reports collection (raw driver, tenantCollection wrapper)', 'pathology-master': 'TestDefinition/TestCategory(hybrid)/Unit(hybrid) (tenant plugin)',
  'pathology-booking': 'PathologyBooking/Patient (tenant plugin)', pathology: 'PathologyTest (tenant plugin)', inventory: 'InventoryItem/InventoryBatch (tenant plugin)',
  doctors: 'Doctor (tenant plugin)', departments: 'Department (tenant plugin)', rooms: 'Room (tenant plugin)', 'doctor-room-directory': 'DoctorRoomDirectory (tenant plugin)',
  appointments: 'Appointment (tenant plugin)', prescriptions: 'Prescription (tenant plugin)', reports: 'Report/Invoice aggregates (tenant plugin)',
  'service-heads': 'ServiceHead (tenant plugin)', 'category-heads': 'CategoryHead (tenant plugin)', prefixes: 'Prefix (tenant plugin)', dashboard: 'aggregates over tenant models (tenant plugin)',
  'counter-management': 'Counter (tenant plugin, per-lab sequences)', 'audit-logs': 'AuditLog (tenant plugin)', 'self-registration': 'SelfRegistration (tenant plugin)',
  auth: 'User (not plugin; handlers filter by caller labId)', 'lab-management': 'Lab (platform; SuperAdmin handlers / caller\'s own lab)', 'subscription-plans': 'SubscriptionPlan (platform)',
  settings: 'User.labSettings / Lab.customRoles of caller\'s lab', payments: 'Lab/SubscriptionPlan (Stage D)', health: 'none',
};
const area = (p) => (p.split('/')[2] || 'health');

const head = ['Endpoint', 'HTTP method', 'Router', 'Public or protected', 'Required authentication', 'Required permission (role/grant)', 'Module gate', 'Tenant ownership requirement',
  'Subscription restriction', 'SuperAdmin access', 'Current implementation', 'Verified: anonymous', 'Verified: SuperAdmin', 'Verified: LabAdmin A (GET sweep)', 'Verified: Technician A (role rules)',
  'Verified: pending lab', 'Verified: rejected lab', 'Verified: suspended lab', 'Verified: expired lab', 'Verified test result'];
const rows = [];
for (const r of gate) {
  const p = r.concrete; const m = r.method;
  const roleRule = P.ROLE_RULES.find((x) => P.methodMatches(x.method, m) && x.path.test(p));
  const modRule = P.MODULE_RULES.find((x) => P.methodMatches(x.method, m) && x.path.test(p));
  const isMixed = P.MIXED.some((re) => re.test(p));
  const saAllowed = P.PLATFORM_ALLOWED_FOR_SUPERADMIN.some((re) => re.test(p));
  const statusExempt = P.matchList(P.STATUS_EXEMPT, m, p);
  const subExempt = statusExempt || P.matchList(P.SUBSCRIPTION_EXEMPT, m, p);
  const access = r.access;
  const perm = access !== 'PROTECTED' ? '-' : isMixed ? 'handler-level checks (platform/mixed area)'
    : roleRule && roleRule.roles ? `${roleRule.roles.join('/')}${roleRule.grantRoutes ? ' or page grant ' + roleRule.grantRoutes.map(String).join('|').replace(/route:/g, '') : ''}` : 'any active user of an approved, subscribed lab';
  const sub = access !== 'PROTECTED' ? '-' : statusExempt ? 'exempt (account/status endpoint)' : subExempt ? 'exempt from subscription check (renewal); lab must be approved' : 'lab approved + active + valid subscription';
  const impl = access === 'PUBLIC' ? 'authGate public allowlist (runs with public context: tenant data access fails closed)'
    : access === 'DISABLED' ? 'authGate: 410 ENDPOINT_DISABLED (maintenance endpoint; source kept)'
      : `authGate (JWT + DB user + lab status${isMixed ? '' : ' + module/role rules'}) + ${area(p) === 'pathology-reports' ? 'tenantCollection wrapper' : 'tenant context'}`;
  const res = r.results || {};
  const expectedAnon = access === 'DISABLED' ? '410' : access === 'PUBLIC' ? 'reachable' : '401';
  const anonOk = access === 'DISABLED' ? /^410/.test(res.anon || '') : access === 'PUBLIC' ? !/^(401|5)/.test(res.anon || '') : /^401/.test(res.anon || '');
  rows.push([r.path, m, r.router, access === 'PROTECTED' ? 'Protected' : access === 'PUBLIC' ? 'Public' : 'Disabled', access === 'PROTECTED' ? 'JWT (Bearer) + active user re-checked in DB' : 'none',
    perm, modRule ? modRule.module : '-', access === 'PROTECTED' ? (TENANT_DATA[area(p)] || 'tenant context') : (area(p) === 'self-registration' ? 'lab resolved server-side from labCode/labId (approved+subscribed only)' : '-'),
    sub, access !== 'PROTECTED' ? '-' : saAllowed ? 'allowed (platform area; handler checks)' : 'denied (PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED)', impl,
    res.anon || '', res.superadmin || '', res.labadminA || '', res.technicianA || '', res.pendingC || '', res.rejectedD || '', res.suspendedE || '', res.expiredF || '',
    anonOk ? `PASS (anon expected ${expectedAnon})` : `FAIL (anon expected ${expectedAnon}, got ${res.anon})`]);
}
fs.writeFileSync(path.join(DIR, 'API_AUTHORIZATION_MATRIX.csv'), [head, ...rows].map((r) => r.map(esc).join(',')).join('\n'));

const cov = JSON.parse(fs.readFileSync(path.join(EVID, 'B-model-coverage.json'), 'utf8'));
const ch = ['Model', 'Collection', 'Tenant mode', 'find/findOne (own only)', 'findById cross-lab', 'countDocuments', 'distinct', 'aggregate', 'updateOne cross-lab matched', 'updateMany matched (own)', 'deleteOne cross-lab deleted', 'bulkWrite cross-lab deleted', 'SuperAdmin read', 'SuperAdmin count', 'No context', 'API-level coverage', 'Result'];
const API = { Patient: 'B-T-02/03/06/07', PathologyInvoice: 'B-T-02/03/04/06', PathologyRegistration: 'B-T-02/03/06/08', TestDefinition: 'B-T-02/03/06', TestCategory: 'B-T-00/04', Doctor: 'B-T-02/03/06, B-U-01', Department: 'B-T-02/03', CategoryHead: 'B-T-02/03, B-L-04b', ServiceHead: 'B-T-00/04', Prefix: 'B-T-00/04', InventoryItem: 'B-T-02/03/06/07', InventoryBatch: 'B-T-06/08', Counter: 'B-T-01/04', AuditLog: 'B-T-04, B-L-04..09', SelfRegistration: 'B-S-01..09', Room: 'B-H-01/02', Unit: 'P-16', TestParameter: 'model-level only (no API route)', TestReferenceRange: 'model-level only (no API route)' };
const crow = cov.map((c) => [c.model, c.collection, c.mode, c.find, c.findById_crossLab, c.count, c.distinct, c.aggregate, c.update_crossLab, c.updateMany_matched, c.delete_crossLab, c.bulkWrite_crossLabDeleted, c.superAdminRead, c.superAdminCount, c.noContext, API[c.model] || 'model-level (P-M-*)', c.result]);
crow.push(['(raw) reports', 'reports (REPORTS_DB_NAME)', 'tenant (wrapper)', 'true', 'blocked', 1, '-', 1, 0, '-', 0, '-', 'denied', 'allowed', 'TENANT_CONTEXT_MISSING', 'P-18, P-21, B-T-02/03/06/07', 'PASS']);
fs.writeFileSync(path.join(DIR, 'TENANT_MODEL_COVERAGE.csv'), [ch, ...crow].map((r) => r.map(esc).join(',')).join('\n'));
console.log(`matrix rows=${rows.length} (pass=${rows.filter((r) => r[19].startsWith('PASS')).length}) coverage rows=${crow.length}`);
