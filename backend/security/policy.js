// Phase 2, Stage B — central API access policy (default deny).
//
// Every /api request is classified here BEFORE any router runs:
//   1. PUBLIC      – explicit allowlist; runs with a "public" security context (tenant data access forbidden).
//   2. DISABLED    – maintenance/debug endpoints removed from the HTTP surface (use scripts instead).
//   3. PLATFORM    – SuperAdmin-only areas (or mixed areas whose handlers do their own role checks).
//   4. TENANT      – laboratory operational/clinical data: lab users only, lab must be approved + subscribed,
//                    SuperAdmin is denied (platform admin is not a clinical user).
// Within TENANT areas, per-route rules add role requirements and module gating.

const ADMIN_ROLES = ['LabAdmin', 'Admin'];
const READ = new Set(['GET', 'HEAD', 'OPTIONS']);

// Roles that work with clinical results (enter results).
const CLINICAL_ROLES = ['LabAdmin', 'Admin', 'Pathology', 'Technician', 'Doctor', 'Pathologist'];
// Stage C: roles that may verify (approve) a report by default (custom roles need the verification page grant).
const { VERIFY_ROLES } = require('../services/reportWorkflow');

/** method: string|'*'; path: RegExp tested against req.originalUrl path (no query). */
const PUBLIC = [
  ['GET', /^\/api\/health\/?$/],
  ['POST', /^\/api\/auth\/(login|logout|forgot-password|reset-password|create-password|request-reset-approval)\/?$/],
  ['POST', /^\/api\/auth\/reset-admin-password\/?$/], // returns 410 Gone (kept so callers get an explicit answer)
  ['GET', /^\/api\/auth\/users-open\/?$/],             // returns 410 Gone
  ['POST', /^\/api\/lab-management\/register\/?$/],
  ['GET', /^\/api\/subscription-plans\/?$/],           // public price list (active plans only)
  ['POST', /^\/api\/self-registration\/by-code\/[^/]+\/?$/],
  ['POST', /^\/api\/self-registration\/[a-f0-9]{24}\/?$/],
  ['POST', /^\/api\/payments\/webhook\/?$/],           // authenticated by gateway signature (Stage D)
];

// Maintenance / debug / data-repair endpoints. They mutate data across records without tenant context
// and are not used by the UI. Kept in source (no deletion) but not reachable over HTTP.
const DISABLED = [
  ['*', /^\/api\/appointments\/(test|test-mark-rahi-completed|book-opd-original)\/?$/],
  ['*', /^\/api\/pathology-invoice\/(test|test-data|admin\/.*)\/?$/],
  ['*', /^\/api\/pathology-registration\/(test|backfill-invoice-ref)\/?$/],
  ['*', /^\/api\/pathology-reports\/admin\/.*$/],
  ['*', /^\/api\/pathology-master\/cleanup-test-definitions\/?$/],
  ['*', /^\/api\/departments\/(migrate-department-ids|test-create)\/?$/],
  ['*', /^\/api\/doctors\/fix-names\/?$/],
  ['*', /^\/api\/self-registration\/?$/],             // legacy lab-less submit (no tenant) — use /by-code/:labCode
  ['*', /^\/api\/counter-management\/(fix-all|rebuild\/.*|ensure\/.*)\/?$/],
];

// Areas available to SuperAdmin. Everything else is denied to SuperAdmin.
// Handlers in these routers perform their own fine-grained role checks.
const PLATFORM_ALLOWED_FOR_SUPERADMIN = [
  /^\/api\/auth(\/|$)/,
  /^\/api\/lab-management(\/|$)/,
  /^\/api\/subscription-plans(\/|$)/,
  /^\/api\/settings\/me\/smtp\/?$/,
  /^\/api\/settings\/me\/lab\/?$/,   // the caller's OWN user-level display settings (User.labSettings), loaded by the shell UI
  /^\/api\/platform(\/|$)/,
];

// Mixed areas: lab users AND SuperAdmin can reach them; handlers decide. Not tenant-operational data.
const MIXED = [
  /^\/api\/auth(\/|$)/,
  /^\/api\/lab-management(\/|$)/,
  /^\/api\/subscription-plans(\/|$)/,
  /^\/api\/settings(\/|$)/,
  /^\/api\/payments(\/|$)/,
];

// Endpoints a lab user may still call while the lab is pending approval / suspended / expired.
// (Account self-service and the information needed to see why access is blocked.)
const STATUS_EXEMPT = [
  ['GET', /^\/api\/auth\/profile\/?$/],
  ['PUT', /^\/api\/auth\/profile\/?$/],
  ['PUT', /^\/api\/auth\/change-password\/?$/],
  ['GET', /^\/api\/lab-management\/my-lab\/?$/],
  ['GET', /^\/api\/settings\/subscription-info\/?$/],
  ['GET', /^\/api\/settings\/me\/lab\/?$/],
];
// Additionally exempt from the SUBSCRIPTION check only (lab must still be approved & active):
const SUBSCRIPTION_EXEMPT = [
  ['*', /^\/api\/payments(\/|$)/],
  ['GET', /^\/api\/subscription-plans(\/|$)/],
];

// Module gating. Modules not listed in a lab's enabledModules are blocked at the API.
// 'hospital' = legacy OPD/IPD functions kept in source but hidden for pathology-only labs.
const MODULE_RULES = [
  { module: 'hospital', method: '*', path: /^\/api\/prescriptions(\/|$)/ },
  { module: 'hospital', method: 'WRITE', path: /^\/api\/appointments(\/|$)/ },
  { module: 'hospital', method: '*', path: /^\/api\/appointments\/(list|counters\/.*|date-range\/.*)\/?$/ },
  { module: 'hospital', method: '*', path: /^\/api\/reports\/(consolidated-opd|central-opd-registration|daily-opd|monthly-opd)\/?$/ },
  { module: 'hospital', method: '*', path: /^\/api\/reports\/?$/ },
  { module: 'hospital', method: '*', path: /^\/api\/reports\/(patient\/[^/]+|[a-f0-9]{24}(\/review)?)\/?$/ },
  { module: 'hospital', method: 'WRITE', path: /^\/api\/(rooms|doctor-room-directory)(\/|$)/ },
  { module: 'inventory', method: '*', path: /^\/api\/inventory(\/|$)/ },
];
const ALL_MODULES = ['pathology', 'inventory', 'reporting', 'hospital'];
const DEFAULT_MODULES = ['pathology', 'inventory', 'reporting']; // hospital modules hidden unless enabled by SuperAdmin

// Role rules inside tenant areas (first match wins). method 'WRITE' = any non-read method.
// grantRoutes: existing per-user page grants (User.allowedRoutes, set by the LabAdmin in "User permissions").
// They are how custom roles receive access today, so a matching grant authorises the operation in addition
// to the listed built-in roles. Destructive deletes have no route grant (admins only).
// Route grant pattern: a literal route prefix; a trailing '*' allows any continuation.
const R = (s) => {
  const wildcard = s.endsWith('*');
  const base = wildcard ? s.slice(0, -1) : s;
  return { test: (route) => (wildcard ? route.startsWith(base) : route === base), toString: () => `route:${s}` };
};
const ROLE_RULES = [
  // Default price-list seeding is called by the cash-receipt screen on load; it is tenant-scoped and only
  // inserts the (currently empty) default list when the caller's lab has no service heads.
  { method: 'POST', path: /^\/api\/service-heads\/seed\/?$/, roles: null },
  // Destructive actions are never authorised by a page grant (custom roles): lab administrators only.
  { method: 'DELETE', path: /^\/api\/(pathology-master|service-heads|category-heads|prefixes|doctors|departments|rooms|doctor-room-directory)(\/|$)/, roles: ADMIN_ROLES },
  // Master data / configuration: lab administrators, or users granted the matching setup page
  { method: 'WRITE', path: /^\/api\/(pathology-master)(\/|$)/, roles: ADMIN_ROLES, grantRoutes: [R('/setup/pathology/*')] },
  { method: 'WRITE', path: /^\/api\/(service-heads|category-heads)(\/|$)/, roles: ADMIN_ROLES, grantRoutes: [R('/setup/category-heads/*')] },
  { method: 'WRITE', path: /^\/api\/prefixes(\/|$)/, roles: ADMIN_ROLES, grantRoutes: [R('/setup/prefixes/*')] },
  { method: 'WRITE', path: /^\/api\/doctors(\/|$)/, roles: ADMIN_ROLES, grantRoutes: [R('/setup/doctors/*')] },
  { method: 'WRITE', path: /^\/api\/(departments|rooms|doctor-room-directory)(\/|$)/, roles: ADMIN_ROLES, grantRoutes: [R('/setup/departments*'), R('/setup/rooms*'), R('/setup/doctor-room-directory*')] },
  // Counter administration (reset/sync) – admins; /next is used by registration screens
  { method: 'POST', path: /^\/api\/counter-management\/next\/[^/]+\/?$/, roles: null },
  { method: 'WRITE', path: /^\/api\/counter-management(\/|$)/, roles: ADMIN_ROLES },
  // Audit logs – admins only
  { method: '*', path: /^\/api\/audit-logs(\/|$)/, roles: ADMIN_ROLES },
  // Destructive operations on financial / patient / clinical records – admins only
  { method: 'DELETE', path: /^\/api\/(patients|pathology-invoice|pathology-registration|pathology-reports|pathology)(\/|$)/, roles: ADMIN_ROLES },
  // Stage C: report verification (approval). Never granted by the result-entry page; only by built-in verifier
  // roles or the dedicated "Report verification" page grant that a LabAdmin gives explicitly.
  { method: 'POST', path: /^\/api\/pathology-reports\/[^/]+\/verify\/?$/, roles: VERIFY_ROLES, grantRoutes: [R('/pathology-module/report-verification*')] },
  // Clinical result entry/modification: clinical roles, or users granted a result-entry page
  { method: 'WRITE', path: /^\/api\/pathology-reports(\/|$)/, roles: CLINICAL_ROLES, grantRoutes: [R('/pathology/test-report*'), R('/pathology-module/test-report*'), R('/pathology/registered-report*'), R('/pathology-module/registered-report*')] },
  // Lab custom role management
  { method: 'WRITE', path: /^\/api\/settings\/roles(\/|$)/, roles: ADMIN_ROLES },
  // Default: every other DELETE in a lab area (inventory, bookings, self-registrations, legacy modules, ...)
  // is a destructive action reserved for lab administrators.
  { method: 'DELETE', path: /^\/api\//, roles: ADMIN_ROLES },
];

function methodMatches(rule, method) {
  if (rule === '*') return true;
  if (rule === 'WRITE') return !READ.has(method);
  return rule === method;
}
function matchList(list, method, p) {
  return list.some(([m, re]) => methodMatches(m, method) && re.test(p));
}

module.exports = {
  ADMIN_ROLES, CLINICAL_ROLES, PUBLIC, DISABLED, PLATFORM_ALLOWED_FOR_SUPERADMIN, MIXED,
  STATUS_EXEMPT, SUBSCRIPTION_EXEMPT, MODULE_RULES, ROLE_RULES, ALL_MODULES, DEFAULT_MODULES,
  methodMatches, matchList, READ,
};
