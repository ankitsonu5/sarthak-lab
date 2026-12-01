const fs = require('fs');
const OUT = 'E:/git/sarthak-lab/backend/audit/phase-1/TEST_CASES.csv';
const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const rows = [];
const add = r => rows.push(r);

// 1. API harness (runtime)
const api = require('./api-results.json').results;
const overrides = {
  'TC-DASH-002': { status: 'FAIL', actual: 'Lab C token: totalPatients=3 = all patients in DB (lab C owns 1). Dashboard aggregates across tenants.' },
  'TC-PAT-004': { status: 'PASS', note: 'Works, but numbering is one global sequence across labs (lab C first patient = PAT000003) — see BUG-031' },
  'TC-SUB-004': { note: 'Real LabAdmin users have no labCode field -> every payment verify/create-order returns "Lab not found" (payments unusable)' },
  'TC-LAB-001': { note: 'Labs are auto-approved & trial auto-activated at registration (labManagement.js:86)' },
  'TC-AUTH-014': { note: 'Root cause: adminKey !== process.env.ADMIN_RESET_KEY passes when both undefined; also literal key EMERGENCY_RESET_2024 (auth.js:770)' },
};
for (const r of api) {
  const o = overrides[r.id] || {};
  add({ id: r.id, module: r.module, title: r.title, type: 'API (runtime)', steps: r.evidence, expected: r.expected, actual: o.actual || r.actual, status: o.status || r.status, evidence: 'scratch harness api-tests.js; DB verified where noted' + (o.note ? ' | ' + o.note : ''), source: r.source });
}
// extra runtime API checks executed manually
add({ id: 'TC-AUTH-016', module: 'Authentication', title: 'NoSQL operator injection in /reset-password cannot reset arbitrary account', type: 'API (runtime)', steps: '1) POST /api/auth/forgot-password {email: superadmin} 2) POST /api/auth/reset-password {"token":{"$ne":null},"newPassword":"Hijacked@123"} 3) login superadmin with Hijacked@123', expected: '400 invalid token; login fails', actual: 'reset 200 "Password reset successfully"; SuperAdmin login with attacker password -> 200', status: 'FAIL', evidence: 'curl transcript in session; isolated DB', source: 'back-end/routes/auth.js:701-717' });
add({ id: 'TC-AUTH-017', module: 'Authentication', title: 'User directory not public', type: 'API (runtime)', steps: 'GET /api/auth/users-open without token', expected: '401', actual: '200, 5 users with email, role, phone', status: 'FAIL', evidence: 'curl', source: 'back-end/routes/auth.js:854' });
add({ id: 'TC-LAB-009', module: 'SuperAdmin', title: 'Lab registration is atomic', type: 'API (runtime)', steps: 'Register 2nd lab whose adminPhone equals existing user phone; retry with same lab email', expected: 'Whole registration rolled back; retry possible', actual: 'E11000 on users.phone_1 after Lab saved -> orphan lab with 0 users; retry returns 409 "A lab with this email already exists"', status: 'FAIL', evidence: 'backend.log E11000; mongosh orphan check', source: 'back-end/routes/labManagement.js:86-130; back-end/models/User.js (phone unique)' });
add({ id: 'TC-XT-001', module: 'Clinical Reports', title: 'Lab C cannot read lab A report by receipt', type: 'API (runtime)', steps: 'Login lab C; GET /api/pathology-reports/by-receipt/1', expected: '404', actual: '200 returns lab A report RPT000002 (patient Uiflow Synthetic)', status: 'FAIL', evidence: 'fetch transcript', source: 'back-end/routes/pathologyReports.js:1029' });
add({ id: 'TC-XT-002', module: 'Clinical Reports', title: 'Lab C report list excludes other labs', type: 'API (runtime)', steps: 'GET /api/pathology-reports as lab C', expected: 'Only lab C reports', actual: '200 includes lab A report + anonymous report', status: 'FAIL', evidence: 'fetch transcript', source: 'back-end/routes/pathologyReports.js:634' });
add({ id: 'TC-XT-003', module: 'Billing', title: 'Lab C cannot read lab A invoice by receipt', type: 'API (runtime)', steps: 'GET /api/pathology-invoice/receipt/1 as lab C', expected: '404', actual: '200 returns lab A invoice with patient PII', status: 'FAIL', evidence: 'fetch transcript', source: 'back-end/routes/pathologyInvoice.js:652' });
add({ id: 'TC-XT-004', module: 'Pathology Workflow', title: 'Lab C cannot read lab A registration by receipt', type: 'API (runtime)', steps: 'GET /api/pathology-registration/receipt/1 as lab C', expected: '404', actual: '200 returns lab A data', status: 'FAIL', evidence: 'fetch transcript', source: 'back-end/routes/pathologyRegistration.js:127' });

// 2. UI crawl (runtime)
const ui = require('./ui-results.json');
let n = 0;
for (const r of ui) {
  if (!r.url || r.url === 'LOGIN' || r.url.startsWith('AFTER-LOGOUT') || r.url.includes('invalid')) continue;
  n++;
  const expectBlocked = (r.role === 'labadmin' && r.url.startsWith('/super-admin')) || (r.role === 'public' && r.url === '/pathology/all-reports');
  const errs = (r.consoleErrors || []).length + (r.pageErrors || []).length + (r.apiFailures || []).length;
  let status, expected, actual;
  if (expectBlocked) { expected = 'Redirect to login/unauthorized'; status = (r.unauthorized || r.finalUrl.startsWith('/auth/login')) ? 'PASS' : 'FAIL'; }
  else if (r.role === 'superadmin' && /all-reports|test-master/.test(r.url)) { expected = 'Role policy decision: SuperAdmin blocked from lab data'; status = r.unauthorized ? 'PASS' : 'FAIL'; }
  else if (r.role.startsWith('pathology-default')) { expected = 'Default Pathology user lands on usable page'; status = r.finalUrl.includes('subscription_expired') ? 'FAIL' : 'PASS'; }
  else { expected = 'Page renders, no console/page/API errors, not 404'; status = (r.notFound || errs > 0) ? (r.notFound ? 'FAIL' : 'PARTIAL') : 'PASS'; }
  actual = `final=${r.finalUrl}; consoleErr=${(r.consoleErrors||[]).length}; pageErr=${(r.pageErrors||[]).length}; api=${(r.apiFailures||[]).join(' | ') || 0}${r.notFound ? '; renders Not Found' : ''}${r.unauthorized ? '; Unauthorized page' : ''}; buttons=${r.buttons}, inputs=${r.inputs}, tables=${r.tables}`;
  add({ id: `TC-UI-${String(n).padStart(3, '0')}`, module: 'UI page load', title: `${r.role}: open ${r.url}`, type: 'Browser (Playwright, runtime)', steps: `Login as ${r.role}; navigate to ${r.url}; wait networkidle`, expected, actual, status, evidence: r.screenshot, source: '' });
}
const inv = ui.find(r => r.url && r.url.includes('invalid'));
add({ id: 'TC-UI-LOGIN-INVALID', module: 'Authentication', title: 'Invalid credentials show an error message in UI', type: 'Browser (runtime)', steps: 'Login form with wrong password, wait 2s', expected: 'Visible "Invalid credentials" message, button re-enabled', actual: 'After 2s button still shows "Signing in..." spinner; no error text visible (API returned 401)', status: 'PARTIAL', evidence: inv?.screenshot || 'screenshots/public__login_invalid.png', source: 'src/app/auth/login/' });
for (const r of ui.filter(x => x.url && x.url.startsWith('AFTER-LOGOUT'))) add({ id: `TC-UI-LOGOUT-${r.role}`, module: 'Authentication', title: `${r.role}: after clearing session, /dashboard redirects to login`, type: 'Browser (runtime)', steps: 'Clear localStorage/sessionStorage, open /dashboard', expected: '/auth/login', actual: r.finalUrl, status: r.finalUrl.startsWith('/auth/login') ? 'PASS' : 'FAIL', evidence: '', source: '' });

// 3. UI workflow (runtime)
const flow = [
  ['TC-FLOW-01', 'Patient', 'Empty patient form shows validation', 'Validation message', 'Toast "Please fix: First Name is required, Age is required"', 'PASS', 'screenshots/flow__10_patient_register_empty_submit.png'],
  ['TC-FLOW-02', 'Patient', 'Register patient via UI', '201, DB record with labId, redirect to billing', 'POST /api/patients/register 201 (PAT000004, regNo 5); redirected to cash receipt', 'PASS', 'screenshots/flow__11_patient_register_valid.png'],
  ['TC-FLOW-03', 'Patient', 'Gender has no default', 'Gender must be explicitly chosen', 'Gender radio pre-selected "Female"; patient saved as Female without user choice', 'FAIL', 'screenshots/labadmin__reception_patient_registration.png'],
  ['TC-FLOW-04', 'Patient', 'Rapid triple-click Save creates one patient', '1 POST', '1 POST observed (page navigates away)', 'PASS', 'screenshots/flow__12_patient_double_submit.png'],
  ['TC-FLOW-05', 'Patient', 'Search patient by name', 'Result listed', 'Patient shown; page load also fired 2x POST /api/counter-management/next/self_registration_* (counter consumed on view)', 'PARTIAL', 'screenshots/flow__13_patient_search.png'],
  ['TC-FLOW-06', 'Pathology Master', 'Create test category via UI', '201', '201 CAT00001; category has no labId (shared across labs)', 'PARTIAL', 'screenshots/flow__02_test_category_add.png'],
  ['TC-FLOW-07', 'Pathology Master', 'Duplicate category rejected', 'Error message', 'No second record created (count=1); no visible message captured', 'PARTIAL', 'screenshots/flow__02b_duplicate_category.png'],
  ['TC-FLOW-08', 'Pathology Master', 'Create service head (price) via UI', '201', '201; saved immediately on "Add" although "Save All Services" button exists; price stored as string "150.00"', 'PARTIAL', 'screenshots/flow__01_service_head_add.png'],
  ['TC-FLOW-09', 'Pathology Master', 'Create single-parameter numeric test definition via UI', '201 + labId', '201 test-definition created; no labId in DB', 'PARTIAL', 'screenshots/flow__06_test_definition_save.png'],
  ['TC-FLOW-10', 'Billing', 'Create & pay invoice for registered patient', 'Invoice PAID, total correct, labId', 'POST /api/pathology-invoice/create 201; INV1 ₹150 PAID, labId set; total verified in DB', 'PASS', 'screenshots/flow__21_cash_receipt_add_test_and_pay.png'],
  ['TC-FLOW-11', 'Pathology Workflow', 'Sample registration from receipt', 'Registration saved with correct doctor/department', 'Saved (201) but Doctor & Department auto-filled "SHALYA CHIKITSA" though none selected', 'FAIL', 'screenshots/flow__21_cash_receipt_add_test_and_pay.png'],
  ['TC-FLOW-12', 'Pathology Workflow', 'Scheduled tests lists registration', 'Listed with status', 'Listed: "Registration Done / Sample Pending"', 'PASS', 'screenshots/flow__23_scheduled_tests.png'],
  ['TC-FLOW-13', 'Pathology Workflow', 'Enter numeric result and save', 'Report saved, status Pending verification, labId, real user', 'RPT000002 saved; reportStatus=Completed immediately; labId missing; createdBy="Current User"; status="normal" with no reference range; GET /api/pathology-invoices 404', 'FAIL', 'screenshots/flow__31_result_save.png'],
  ['TC-FLOW-14', 'Clinical Reports', 'Print report', 'Lab branding, patient UHID, units, ranges, verified only if verified', 'Print works; header "LAB BOOK PATHOLOGY" not lab name; PATIENT ID shows regNo 5 not PAT000004; empty unit/normal value; "✓ ELECTRONICALLY VERIFIED / Pathologist" printed with no verification', 'FAIL', 'screenshots/flow__41_report_action_0_row1.png'],
  ['TC-FLOW-15', 'Clinical Reports', 'Anonymous report does not appear in lab list', 'Not listed', 'Report "AUDIT-UNAUTH" created without token appears in lab A All Reports and prints as electronically verified', 'FAIL', 'screenshots/flow__41_report_action_0.png'],
  ['TC-FLOW-16', 'Clinical Reports', 'PDF download from report list', 'PDF downloadable', 'No PDF/download action in list (View/Edit/Print/Share only)', 'NOT IMPLEMENTED', 'screenshots/flow__40_all_reports_list.png'],
  ['TC-FLOW-17', 'Dashboard', 'Lab dashboard counts only own data', 'Total Reports = own reports', 'Lab A dashboard "Total Reports 1" before lab A created any report (counted anonymous report)', 'FAIL', 'screenshots/labadmin__dashboard.png'],
  ['TC-FLOW-18', 'Billing', 'Cash receipt page load has no side-effect writes', 'Only GETs on load', 'Page load fires POST /api/category-heads (400) and POST /api/service-heads/seed; 404 GET /api/service-heads/PATHOLOGY', 'FAIL', 'screenshots/labadmin__cash_receipt_register_opt_ipd.png'],
];
for (const [id, module, title, expected, actual, status, evidence] of flow) add({ id, module, title, type: 'Browser workflow (runtime)', steps: 'See FUNCTIONAL_TEST_REPORT.md §4', expected, actual, status, evidence, source: '' });

// 4. Not tested / not implemented
const nt = [
  ['Billing', 'Discount on invoice', 'NOT TESTED'], ['Billing', 'Partial payment & outstanding balance', 'NOT TESTED'], ['Billing', 'Refund', 'NOT TESTED'], ['Billing', 'Invoice cancellation', 'NOT TESTED'], ['Billing', 'Daily cash summary totals vs DB', 'NOT TESTED'],
  ['Clinical Reports', 'High/Low flags against reference ranges', 'NOT TESTED'], ['Clinical Reports', 'Age/gender-specific ranges', 'NOT TESTED'], ['Clinical Reports', 'Critical values', 'NOT IMPLEMENTED'], ['Clinical Reports', 'Multi-page report', 'NOT TESTED'], ['Clinical Reports', 'classic/modern/professional templates', 'NOT TESTED'],
  ['Pathology Workflow', 'Result verification / approval / release', 'NOT IMPLEMENTED'], ['Pathology Workflow', 'Barcode / sample label', 'NOT IMPLEMENTED'], ['Pathology Workflow', 'Partial results', 'NOT TESTED'], ['Pathology Workflow', 'Report edit after completion audit', 'NOT TESTED'],
  ['Pathology Master', 'Multi-parameter / nested / document tests', 'NOT TESTED'], ['Pathology Master', 'Test panels / profiles', 'NOT TESTED'], ['Pathology Master', 'Test deactivation', 'NOT TESTED'],
  ['Lab Admin', 'Logo upload & branding on report', 'NOT TESTED'], ['Lab Admin', 'SMTP configuration (real send blocked by design)', 'NOT TESTED'], ['Lab Admin', 'Custom role create & enforcement in UI', 'NOT TESTED'], ['Lab Admin', 'Doctors / prefixes / counters CRUD', 'NOT TESTED'],
  ['SuperAdmin', 'Plan CRUD via UI', 'NOT TESTED'], ['SuperAdmin', 'Extend trial / upgrade plan endpoints', 'NOT TESTED'], ['SuperAdmin', 'Bulk trial notifications (email)', 'NOT TESTED'],
  ['Inventory', 'Inventory UI CRUD (API tested only)', 'NOT TESTED'], ['Reporting', 'Daily/monthly reports figures vs DB', 'NOT TESTED'], ['Patient', 'Patient edit via UI', 'NOT TESTED'], ['Patient', 'Patient history view', 'NOT TESTED'],
  ['Integrations', 'WhatsApp share (wa.me link; not executed by policy)', 'NOT TESTED'], ['Payments', 'Razorpay live checkout (package not installed; no keys)', 'BLOCKED'],
];
nt.forEach(([module, title, status], i) => add({ id: `TC-NT-${String(i + 1).padStart(3, '0')}`, module, title, type: '-', steps: '', expected: '', actual: status === 'NOT IMPLEMENTED' ? 'Feature absent (static evidence in MODULE_INVENTORY.md / DATABASE_MODEL_INVENTORY.md)' : 'Not executed in Phase 1', status, evidence: '', source: '' }));

const cols = ['id', 'module', 'title', 'type', 'steps', 'expected', 'actual', 'status', 'evidence', 'source'];
fs.writeFileSync(OUT, [cols.join(','), ...rows.map(r => cols.map(c => esc(r[c])).join(','))].join('\n'));
const c = rows.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
const exec = rows.filter(r => !['NOT TESTED', 'NOT IMPLEMENTED', 'BLOCKED'].includes(r.status) || r.type !== '-').length;
console.log('rows', rows.length, c, 'executed', rows.filter(r => r.type !== '-').length, 'uiPages', n);
