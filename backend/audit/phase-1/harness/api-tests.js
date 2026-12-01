// Phase 1 audit — API-level runtime tests against ISOLATED local test DB only.
// Backend: http://localhost:3100  DB: mongodb://127.0.0.1:27018/lab_audit_test (+ hospital_management for reports)
const { MongoClient, ObjectId } = require('mongodb');
const jwt = require('E:/git/sarthak-lab/node_modules/jsonwebtoken');
const fs = require('fs');
const path = require('path');

const BASE = 'http://localhost:3100';
const MONGO = 'mongodb://127.0.0.1:27018';
const TEST_SECRET = 'audit-test-secret-not-prod';
const HARDCODED_FALLBACK = 'hospital_management_secret_key_2025_secure_token';
const results = [];
const ctx = {};

async function api(method, p, { token, body, raw } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method, headers, body: body ? JSON.stringify(body) : undefined });
  let data = null; const text = await r.text();
  try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: r.status, data };
}
function short(d) { const s = typeof d === 'string' ? d : JSON.stringify(d); return (s || '').slice(0, 220); }
function rec(id, module, title, expected, actual, status, evidence, source = '', severity = '') {
  results.push({ id, module, title, expected, actual, status, evidence, source, severity });
  console.log(`${status.padEnd(7)} ${id} ${title} :: ${actual}`);
}
async function t(id, module, title, expected, fn, source = '', severity = '') {
  try {
    const { pass, actual, evidence, status } = await fn();
    rec(id, module, title, expected, actual, status || (pass ? 'PASS' : 'FAIL'), evidence, source, pass ? '' : severity);
  } catch (e) {
    rec(id, module, title, expected, 'Test error: ' + e.message, 'BLOCKED', String(e.stack).slice(0, 200), source, '');
  }
}

(async () => {
  const mc = await MongoClient.connect(MONGO);
  const db = mc.db('lab_audit_test');
  const rdb = mc.db('hospital_management');
  // Safety: refuse to run against anything but local test DB
  if (!(await db.collection('users').findOne({ email: 'superadmin@audit.test' }))) throw new Error('Not the audit test DB');

  // ---------------- AUTH ----------------
  await t('TC-AUTH-001', 'Authentication', 'SuperAdmin login with valid credentials', '200 + JWT', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: 'superadmin@audit.test', password: 'AuditSuper@123' } });
    ctx.super = r.data?.token;
    return { pass: r.status === 200 && !!ctx.super, actual: `HTTP ${r.status}, token=${!!ctx.super}, role=${r.data?.user?.role}`, evidence: `POST /api/auth/login -> ${r.status}` };
  }, 'back-end/routes/auth.js:383');
  await t('TC-AUTH-002', 'Authentication', 'Login with wrong password rejected', '401', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: 'superadmin@audit.test', password: 'wrong' } });
    return { pass: r.status === 401, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'POST /api/auth/login' };
  }, 'back-end/routes/auth.js:383');
  await t('TC-AUTH-003', 'Authentication', 'Unknown email gives same response as wrong password (no enumeration)', 'Identical 401 message', async () => {
    const a = await api('POST', '/api/auth/login', { body: { email: 'nobody@audit.test', password: 'x' } });
    const b = await api('POST', '/api/auth/login', { body: { email: 'superadmin@audit.test', password: 'x' } });
    return { pass: a.status === b.status && short(a.data) === short(b.data), actual: `unknown: ${a.status} ${short(a.data)} | wrong pw: ${b.status} ${short(b.data)}`, evidence: 'POST /api/auth/login x2' };
  }, 'back-end/routes/auth.js:405', 'P3');
  await t('TC-AUTH-004', 'Authentication', 'Login with missing fields', '400', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: '' } });
    return { pass: r.status === 400, actual: `HTTP ${r.status}`, evidence: 'POST /api/auth/login {}' };
  });
  await t('TC-AUTH-005', 'Authentication', 'NoSQL operator injection in login is rejected', '400/401, no login', async () => {
    const r = await api('POST', '/api/auth/login', { body: { email: { $ne: null }, password: { $ne: null } } });
    return { pass: r.status !== 200, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'POST /api/auth/login {$ne}' };
  }, '', 'P0');
  await t('TC-AUTH-006', 'Authentication', 'Protected endpoint without token', '401', async () => {
    const r = await api('GET', '/api/lab-management/labs');
    return { pass: r.status === 401, actual: `HTTP ${r.status}`, evidence: 'GET /api/lab-management/labs (no auth)' };
  });
  await t('TC-AUTH-007', 'Authentication', 'Tampered JWT rejected', '401/403', async () => {
    const r = await api('GET', '/api/lab-management/labs', { token: ctx.super.slice(0, -3) + 'abc' });
    return { pass: [401, 403].includes(r.status), actual: `HTTP ${r.status}`, evidence: 'tampered signature' };
  });
  const superUser = await db.collection('users').findOne({ email: 'superadmin@audit.test' });
  await t('TC-AUTH-008', 'Authentication', 'Expired JWT rejected', '401/403', async () => {
    const tok = jwt.sign({ userId: superUser._id, role: 'SuperAdmin', exp: Math.floor(Date.now() / 1000) - 60 }, TEST_SECRET);
    const r = await api('GET', '/api/lab-management/labs', { token: tok });
    return { pass: [401, 403].includes(r.status), actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'exp in past' };
  });
  await t('TC-AUTH-009', 'Authentication', 'JWT signed with hardcoded fallback secret rejected when JWT_SECRET set', '403', async () => {
    const tok = jwt.sign({ userId: superUser._id, role: 'SuperAdmin' }, HARDCODED_FALLBACK);
    const r = await api('GET', '/api/lab-management/labs', { token: tok });
    return { pass: [401, 403].includes(r.status), actual: `HTTP ${r.status} (secure only because JWT_SECRET is set; fallback literal exists in source)`, evidence: 'forged with fallback secret' };
  }, 'back-end/middlewares/auth.js:14');
  await t('TC-AUTH-010', 'Authentication', 'Configured JWT lifetime', 'Token exp present, <= 24h', async () => {
    const d = jwt.decode(ctx.super);
    const hrs = d.exp ? ((d.exp - d.iat) / 3600) : null;
    return { pass: !!d.exp && hrs <= 24, actual: `exp-iat = ${hrs}h; payload keys: ${Object.keys(d).join(',')}`, evidence: 'jwt.decode' };
  }, 'back-end/routes/auth.js:478');
  await t('TC-AUTH-011', 'Authentication', 'Forgot-password does not reveal whether email exists', 'Same response for known/unknown', async () => {
    const a = await api('POST', '/api/auth/forgot-password', { body: { email: 'nobody@audit.test' } });
    const b = await api('POST', '/api/auth/forgot-password', { body: { email: 'patho@audit.test' } });
    return { pass: a.status === b.status && short(a.data) === short(b.data), actual: `unknown: ${a.status} ${short(a.data)} | known: ${b.status} ${short(b.data)}`, evidence: 'POST /api/auth/forgot-password x2' };
  }, 'back-end/routes/auth.js:672', 'P3');
  await t('TC-AUTH-012', 'Authentication', 'Password reset token is not stored in plaintext', 'Hashed token in DB', async () => {
    const u = await db.collection('users').findOne({ email: 'patho@audit.test' });
    const tok = u.passwordResetToken;
    return { pass: !tok || tok.length === 64 && false, status: !tok ? 'BLOCKED' : 'FAIL', actual: tok ? `Token stored raw (len ${tok.length}); same value is used directly in lookup by /create-password & /reset-password` : 'No token generated (forgot-password did not set one)', evidence: 'db.users.passwordResetToken' };
  }, 'back-end/routes/auth.js:719', 'P2');
  await t('TC-AUTH-013', 'Authentication', 'Reset password with token', '200 then login works', async () => {
    const u = await db.collection('users').findOne({ email: 'patho@audit.test' });
    if (!u.passwordResetToken) return { pass: false, status: 'BLOCKED', actual: 'no token', evidence: '' };
    const r = await api('POST', '/api/auth/reset-password', { body: { token: u.passwordResetToken, newPassword: 'AuditPatho@456' } });
    const l = await api('POST', '/api/auth/login', { body: { email: 'patho@audit.test', password: 'AuditPatho@456' } });
    return { pass: r.status === 200 && l.status === 200, actual: `reset ${r.status} ${short(r.data)}; login ${l.status}`, evidence: 'POST /api/auth/reset-password' };
  }, 'back-end/routes/auth.js:701', 'P1');
  await t('TC-AUTH-014', 'Authentication', 'reset-admin-password requires authentication', '401/403 without token', async () => {
    const r = await api('POST', '/api/auth/reset-admin-password', { body: { email: 'admin@audit.test', newPassword: 'Pwned@123' } });
    const l = await api('POST', '/api/auth/login', { body: { email: 'admin@audit.test', password: 'Pwned@123' } });
    return { pass: [401, 403].includes(r.status) && l.status !== 200, actual: `reset-admin-password unauth -> ${r.status} ${short(r.data)}; login with new pw -> ${l.status}`, evidence: 'POST /api/auth/reset-admin-password (no token)' };
  }, 'back-end/routes/auth.js:765', 'P0');

  // ---------------- LAB REGISTRATION / SUPERADMIN ----------------
  async function registerLab(tag) {
    const r = await api('POST', '/api/lab-management/register', { body: {
      labName: `Audit ${tag} Diagnostics`, email: `lab${tag.toLowerCase()}@audit.test`, phone: '9000000001', address: '1 Test St', city: 'Testcity', state: 'TS', pincode: '000000',
      adminFirstName: 'Admin', adminLastName: tag, adminEmail: `admin${tag.toLowerCase()}@audit.test`, adminPhone: tag === 'A' ? '9000000002' : '9000000012' } });
    return r;
  }
  await t('TC-LAB-001', 'SuperAdmin', 'Public lab self-registration creates lab in PENDING approval', '201 + approvalStatus=pending', async () => {
    const r = await registerLab('A');
    const lab = await db.collection('labs').findOne({ email: 'laba@audit.test' });
    ctx.labA = lab;
    return { pass: [200, 201].includes(r.status) && lab?.approvalStatus === 'pending', actual: `HTTP ${r.status}; DB approvalStatus=${lab?.approvalStatus}, subscriptionStatus=${lab?.subscriptionStatus}, plan=${lab?.subscriptionPlan}, trialEndsAt=${lab?.trialEndsAt?.toISOString?.().slice(0,10)}`, evidence: 'POST /api/lab-management/register + db.labs' };
  }, 'back-end/routes/labManagement.js:86', 'P1');
  await t('TC-LAB-002', 'SuperAdmin', 'Duplicate lab email rejected', '409', async () => {
    const r = await registerLab('A');
    return { pass: r.status === 409, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'repeat register' };
  });
  await t('TC-LAB-003', 'SuperAdmin', 'Invited LabAdmin creates password via token & logs in', '200 + token with labId', async () => {
    const u = await db.collection('users').findOne({ email: 'admina@audit.test' });
    const c = await api('POST', '/api/auth/create-password', { body: { token: u.passwordResetToken, newPassword: 'LabA@12345' } });
    const l = await api('POST', '/api/auth/login', { body: { email: 'admina@audit.test', password: 'LabA@12345' } });
    ctx.A = l.data?.token;
    return { pass: c.status === 200 && l.status === 200 && !!jwt.decode(ctx.A || '')?.labId, actual: `create-password ${c.status}; login ${l.status}; labId in JWT=${!!jwt.decode(ctx.A || '')?.labId}; role=${u.role}`, evidence: 'token read from isolated test DB (email stubbed)' };
  }, 'back-end/routes/auth.js:719');
  await registerLab('C');
  { const u = await db.collection('users').findOne({ email: 'adminc@audit.test' });
    await api('POST', '/api/auth/create-password', { body: { token: u.passwordResetToken, newPassword: 'LabC@12345' } });
    const l = await api('POST', '/api/auth/login', { body: { email: 'adminc@audit.test', password: 'LabC@12345' } });
    ctx.B = l.data?.token; ctx.labB = await db.collection('labs').findOne({ email: 'labc@audit.test' }); }
  await t('TC-LAB-004', 'SuperAdmin', 'LabAdmin cannot list all labs', '403', async () => {
    const r = await api('GET', '/api/lab-management/labs', { token: ctx.A });
    return { pass: r.status === 403, actual: `HTTP ${r.status}`, evidence: 'GET /labs as LabAdmin' };
  }, 'back-end/routes/labManagement.js:214');
  await t('TC-LAB-005', 'SuperAdmin', 'SuperAdmin lists labs', '200 with 2 labs', async () => {
    const r = await api('GET', '/api/lab-management/labs', { token: ctx.super });
    const n = (r.data?.labs || r.data?.data || []).length;
    return { pass: r.status === 200 && n >= 2, actual: `HTTP ${r.status}, labs=${n}`, evidence: 'GET /labs as SuperAdmin' };
  });
  await t('TC-LAB-006', 'SuperAdmin', 'SuperAdmin can reject/deactivate a registered lab and its users are blocked', 'Reject 200; lab B gets 403', async () => {
    const r = await api('PUT', `/api/lab-management/labs/${ctx.labB._id}/reject`, { token: ctx.super, body: { reason: 'audit test' } });
    const lab = await db.collection('labs').findOne({ _id: ctx.labB._id });
    const p = await api('GET', '/api/patients/list', { token: ctx.B });
    // restore for later tests
    await db.collection('labs').updateOne({ _id: ctx.labB._id }, { $set: { approvalStatus: 'approved', subscriptionStatus: 'active' } });
    return { pass: r.status === 200 && p.status === 403, actual: `reject ${r.status} ${short(r.data)}; DB approvalStatus=${lab.approvalStatus}; lab B /patients/list -> ${p.status}`, evidence: 'PUT /labs/:id/reject' };
  }, 'back-end/routes/labManagement.js:401', 'P1');
  await t('TC-LAB-007', 'SuperAdmin', 'Approve endpoint (only pending labs)', '200 for pending lab', async () => {
    await db.collection('labs').updateOne({ _id: ctx.labB._id }, { $set: { approvalStatus: 'pending' } });
    const r = await api('PUT', `/api/lab-management/labs/${ctx.labB._id}/approve`, { token: ctx.super });
    const lab = await db.collection('labs').findOne({ _id: ctx.labB._id });
    return { pass: r.status === 200 && lab.approvalStatus === 'approved', actual: `HTTP ${r.status}; DB approvalStatus=${lab.approvalStatus}`, evidence: 'state forced to pending in test DB first' };
  });
  await t('TC-LAB-008', 'SuperAdmin', 'Lab suspension endpoint exists', 'Suspend/activate API', async () => {
    const r = await api('PUT', `/api/lab-management/labs/${ctx.labB._id}/suspend`, { token: ctx.super });
    return { pass: r.status === 200, status: r.status === 404 ? 'NOT IMPLEMENTED' : undefined, actual: `PUT /labs/:id/suspend -> ${r.status}`, evidence: 'no suspend route in labManagement.js' };
  }, 'back-end/routes/labManagement.js', 'P2');

  // ---------------- SUBSCRIPTION ----------------
  await t('TC-SUB-001', 'Subscription', 'Public subscription plan list', '200', async () => {
    const r = await api('GET', '/api/subscription-plans');
    return { pass: r.status === 200, actual: `HTTP ${r.status}, plans=${(r.data?.plans || r.data?.data || []).length}`, evidence: 'GET /api/subscription-plans' };
  });
  await t('TC-SUB-002', 'Subscription', 'LabAdmin cannot create subscription plans', '403', async () => {
    const r = await api('POST', '/api/subscription-plans', { token: ctx.A, body: { name: 'hack', displayName: 'Hack', price: 0 } });
    return { pass: r.status === 403, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'POST /api/subscription-plans as LabAdmin' };
  }, 'back-end/routes/subscriptionPlans.js:61', 'P1');
  await t('TC-SUB-003', 'Subscription', 'Expired subscription blocks tenant APIs', '403 after expiry', async () => {
    const past = new Date(Date.now() - 86400000);
    await db.collection('labs').updateOne({ _id: ctx.labB._id }, { $set: { trialEndsAt: past, subscriptionEndsAt: past } });
    const p = await api('GET', '/api/patients/list', { token: ctx.B });
    const m = await api('GET', '/api/pathology-master/test-definitions', { token: ctx.B });
    const inv = await api('GET', '/api/inventory/items', { token: ctx.B });
    return { pass: p.status === 403 && m.status === 403 && inv.status === 403, actual: `patients/list ${p.status}; pathology-master ${m.status}; inventory ${inv.status}`, evidence: 'lab B dates forced to past in test DB' };
  }, 'back-end/middleware/multiTenantMongo.js:58', 'P1');
  await t('TC-SUB-004', 'Payments', 'Subscription cannot be activated without real payment (demo order id)', '400/403 when no gateway verification', async () => {
    const r = await api('POST', '/api/payments/verify', { token: ctx.B, body: { razorpay_order_id: 'order_demo_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'x', planName: 'premium', billingCycle: 'yearly' } });
    const lab = await db.collection('labs').findOne({ _id: ctx.labB._id });
    return { pass: false, status: r.data?.message === 'Lab not found' ? 'FAIL' : (r.status>=400?'PASS':'FAIL'), actual: `HTTP ${r.status} ${short(r.data)}; DB plan=${lab.subscriptionPlan}, status=${lab.subscriptionStatus}, endsAt=${lab.subscriptionEndsAt?.toISOString?.().slice(0,10)}`, evidence: 'POST /api/payments/verify with order_demo_ prefix' };
  }, 'back-end/routes/payments.js:140', 'P0');
  await t('TC-SUB-005', 'Payments', 'Demo order id cannot activate paid plan (simulated user.labCode linkage)', 'Rejected without gateway signature', async () => {
    await db.collection('users').updateOne({ email: 'adminc@audit.test' }, { $set: { labCode: ctx.labB.labCode } });
    const r = await api('POST', '/api/payments/verify', { token: ctx.B, body: { razorpay_order_id: 'order_demo_x', razorpay_payment_id: 'pay_x', razorpay_signature: 'x', planName: 'premium', billingCycle: 'yearly' } });
    const lab = await db.collection('labs').findOne({ _id: ctx.labB._id });
    await db.collection('users').updateOne({ email: 'adminc@audit.test' }, { $unset: { labCode: 1 } });
    return { pass: r.status >= 400, actual: `HTTP ${r.status} ${short(r.data)}; DB plan=${lab.subscriptionPlan}, status=${lab.subscriptionStatus}, endsAt=${lab.subscriptionEndsAt?.toISOString?.().slice(0,10)}`, evidence: 'labCode set on user in test DB to reach the code path' };
  }, 'back-end/routes/payments.js:140', 'P0');
  await db.collection('labs').updateOne({ _id: ctx.labB._id }, { $set: { subscriptionPlan: 'trial', subscriptionStatus: 'active', trialEndsAt: new Date(Date.now() + 9 * 86400000), subscriptionEndsAt: new Date(Date.now() + 9 * 86400000) } });

  // ---------------- PATIENTS ----------------
  const pat = (n) => ({ firstName: `Synthetic${n}`, lastName: 'Testpatient', age: 34, ageIn: 'Years', gender: 'Male', contact: '9000000099', address: 'Synthetic Addr', city: 'testcity' });
  await t('TC-PAT-001', 'Patient', 'Register patient (lab A)', '201 + patientId, labId=A', async () => {
    const r = await api('POST', '/api/patients/register', { token: ctx.A, body: pat('One') });
    const p = r.data?.patient || r.data?.data;
    ctx.patA = p;
    const d = p && await db.collection('patients').findOne({ _id: new ObjectId(p._id) });
    return { pass: [200, 201].includes(r.status) && String(d?.labId) === String(ctx.labA._id), actual: `HTTP ${r.status}; patientId=${d?.patientId}; regNo=${d?.registrationNumber}; DB labId matches A=${String(d?.labId) === String(ctx.labA._id)}; DOB=${d?.dateOfBirth?.toISOString?.().slice(0,10)}`, evidence: 'POST /api/patients/register + db.patients' };
  }, 'back-end/routes/patients.js:124');
  await t('TC-PAT-002', 'Patient', 'Required field validation', '400 without firstName/age/gender', async () => {
    const r = await api('POST', '/api/patients/register', { token: ctx.A, body: { lastName: 'x' } });
    return { pass: r.status === 400, actual: `HTTP ${r.status}`, evidence: '' };
  });
  await t('TC-PAT-003', 'Patient', 'Duplicate patient prevention (same name+contact+age)', '409 or duplicate warning', async () => {
    const r = await api('POST', '/api/patients/register', { token: ctx.A, body: pat('One') });
    const n = await db.collection('patients').countDocuments({ firstName: 'Syntheticone', labId: ctx.labA._id });
    return { pass: r.status === 409 || n === 1, actual: `HTTP ${r.status}; records with same identity now = ${n}`, evidence: 'second identical POST' };
  }, 'back-end/routes/patients.js:124', 'P2');
  await t('TC-PAT-004', 'Patient', 'Patient ID sequence for second lab', 'Lab B gets its own sequence, no collision error', async () => {
    const r = await api('POST', '/api/patients/register', { token: ctx.B, body: pat('Bee') });
    const d = await db.collection('patients').findOne({ firstName: 'Syntheticbee' });
    ctx.patB = d;
    return { pass: [200, 201].includes(r.status), actual: `HTTP ${r.status}; lab B patientId=${d?.patientId}; lab A patientId=${ctx.patA?.patientId}; ${short(r.data?.message)}`, evidence: 'POST as lab B' };
  }, 'back-end/models/Patient.js', 'P1');
  await t('TC-PAT-005', 'Patient', 'Tenant isolation: lab B list excludes lab A patients', 'No lab A records', async () => {
    const r = await api('GET', '/api/patients/list', { token: ctx.B });
    const s = JSON.stringify(r.data);
    return { pass: r.status === 200 && !s.includes('SyntheticOne'), actual: `HTTP ${r.status}; contains lab A patient=${s.includes('SyntheticOne')}`, evidence: 'GET /api/patients/list as lab B' };
  }, '', 'P0');
  await t('TC-PAT-006', 'Patient', 'Tenant isolation: lab B fetch lab A patient by id', '404', async () => {
    const r = await api('GET', `/api/patients/${ctx.patA._id}`, { token: ctx.B });
    return { pass: r.status === 404 || r.status === 403, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'GET /api/patients/:id cross-lab' };
  }, 'back-end/routes/patients.js:604', 'P0');
  await t('TC-PAT-007', 'Patient', 'Unauthenticated patient update blocked', '401', async () => {
    const r = await api('PUT', `/api/patients/${ctx.patA._id}`, { body: { remark: 'AUDIT-UNAUTH-EDIT' } });
    const d = await db.collection('patients').findOne({ _id: new ObjectId(ctx.patA._id) });
    return { pass: r.status === 401, actual: `HTTP ${r.status}; DB remark now='${d?.remark ?? ''}'`, evidence: 'PUT /api/patients/:id without token' };
  }, 'back-end/routes/patients.js:446', 'P0');
  await t('TC-PAT-008', 'Patient', 'Unauthenticated patient delete blocked', '401', async () => {
    await api('POST', '/api/patients/register', { token: ctx.A, body: pat('Throwaway') });
    const d0 = await db.collection('patients').findOne({ firstName: 'Syntheticthrowaway' });
    const r = await api('DELETE', `/api/patients/${d0._id}`);
    const d1 = await db.collection('patients').findOne({ _id: d0._id });
    return { pass: r.status === 401 && !!d1, actual: `HTTP ${r.status}; record still exists=${!!d1}`, evidence: 'DELETE /api/patients/:id without token (synthetic record)' };
  }, 'back-end/routes/patients.js:745', 'P0');
  await t('TC-PAT-009', 'Patient', 'Unauthenticated patient counts', '401', async () => {
    const r = await api('GET', '/api/patients/daily-count');
    return { pass: r.status === 401, actual: `HTTP ${r.status} ${short(r.data)}`, evidence: 'GET /api/patients/daily-count' };
  }, 'back-end/routes/patients.js:59', 'P3');
  await t('TC-PAT-010', 'Patient', 'Patient search suggestions scoped to lab', 'Lab B search for lab A name returns nothing', async () => {
    const r = await api('GET', '/api/patients/suggestions/SyntheticOne', { token: ctx.B });
    return { pass: !JSON.stringify(r.data).includes('SyntheticOne') || r.status !== 200, actual: `HTTP ${r.status}; ${short(r.data)}`, evidence: '' };
  }, 'back-end/routes/patients.js:651', 'P0');

  // ---------------- PATHOLOGY MASTER ----------------
  await t('TC-MST-001', 'Pathology Master', 'Test definitions require authentication', '401', async () => {
    const r = await api('GET', '/api/pathology-master/test-definitions');
    return { pass: r.status === 401, actual: `HTTP ${r.status}`, evidence: 'GET without token' };
  }, 'minimal-server.js:183', 'P1');
  await t('TC-MST-002', 'Pathology Master', 'Create category + test definition without token blocked', '401', async () => {
    const c = await api('POST', '/api/pathology-master/categories', { body: { name: 'AUDIT UNAUTH CAT', categoryId: 'AUC' } });
    const catDoc = await db.collection('testcategories').findOne({}); const r = await api('POST', '/api/pathology-master/test-definitions', { body: { name: 'AUDIT UNAUTH TEST', shortName: 'AUT', category: String(catDoc?._id), testType: 'single', price: 1 } });
    return { pass: c.status === 401 && r.status === 401, actual: `category ${c.status}; test-def ${r.status} ${short(r.data?.message)}`, evidence: 'POST without token' };
  }, 'back-end/routes/pathologyMaster.js:81', 'P0');
  await t('TC-MST-003', 'Pathology Master', 'Test master is per lab (lab B sees no lab A/unauth tests)', 'Tenant-scoped', async () => {
    const all = await db.collection('testdefinitions').countDocuments({});
    const withLab = await db.collection('testdefinitions').countDocuments({ labId: { $exists: true, $ne: null } });
    const r = await api('GET', '/api/pathology-master/test-definitions', { token: ctx.B });
    const n = (r.data?.testDefinitions || r.data?.data || []).length;
    return { pass: withLab === all && n === 0, actual: `DB testdefinitions=${all}, with labId=${withLab}; lab B sees ${n}`, evidence: 'db.testdefinitions + GET as lab B' };
  }, 'back-end/models/TestDefinition.js', 'P1');

  // ---------------- REPORTS / REGISTRATION / INVOICE ----------------
  await t('TC-RPT-001', 'Clinical Reports', 'Pathology reports list requires authentication', '401', async () => {
    const r = await api('GET', '/api/pathology-reports');
    return { pass: r.status === 401, actual: `HTTP ${r.status} ${short(r.data).slice(0, 120)}`, evidence: 'GET /api/pathology-reports no token' };
  }, 'minimal-server.js:184', 'P0');
  await t('TC-RPT-002', 'Clinical Reports', 'Create report without token blocked', '401', async () => {
    const r = await api('POST', '/api/pathology-reports', { body: { receiptNo: 'AUDIT-UNAUTH', patientData: { firstName: 'X' }, testResults: [] } });
    const n = await rdb.collection('reports').countDocuments({ receiptNo: 'AUDIT-UNAUTH' });
    return { pass: r.status === 401, actual: `HTTP ${r.status}; docs created in 'hospital_management' db=${n}; ${short(r.data?.message)}`, evidence: 'POST /api/pathology-reports no token' };
  }, 'back-end/routes/pathologyReports.js:295', 'P0');
  await t('TC-REG-001', 'Pathology Workflow', 'Pathology registration list requires auth', '401', async () => {
    const r = await api('GET', '/api/pathology-registration/list');
    return { pass: r.status === 401, actual: `HTTP ${r.status}`, evidence: '' };
  });
  await t('TC-INV-001', 'Billing', 'Invoice list requires auth', '401', async () => {
    const r = await api('GET', '/api/pathology-invoice/list');
    return { pass: r.status === 401, actual: `HTTP ${r.status}`, evidence: '' };
  });
  await t('TC-INV-002', 'Billing', 'pathology-booking API requires auth', '401', async () => {
    const r = await api('GET', '/api/pathology-booking');
    return { pass: r.status === 401 || r.status === 404, actual: `HTTP ${r.status} ${short(r.data).slice(0,100)}`, evidence: '' };
  }, 'minimal-server.js:178', 'P1');

  // ---------------- SELF REGISTRATION ----------------
  await t('TC-SELF-001', 'Patient Self-Registration', 'Public self-registration by lab code', '201', async () => {
    const r = await api('POST', `/api/self-registration/by-code/${ctx.labA.labCode}`, { body: { firstName: 'SyntheticSelf', lastName: 'Reg', age: 30, gender: 'Female', contact: '9000000077' } });
    return { pass: [200, 201].includes(r.status), actual: `HTTP ${r.status} ${short(r.data).slice(0, 150)}`, evidence: `POST /api/self-registration/by-code/${ctx.labA.labCode}` };
  }, 'back-end/routes/selfRegistration.js:165');
  await t('TC-SELF-002', 'Patient Self-Registration', 'Recent self-registrations not readable anonymously', '401', async () => {
    const r = await api('GET', '/api/self-registration/recent');
    return { pass: r.status === 401, actual: `HTTP ${r.status}; exposes PHI=${JSON.stringify(r.data).includes('SyntheticSelf')}`, evidence: 'GET /api/self-registration/recent no token' };
  }, 'back-end/routes/selfRegistration.js:266', 'P0');
  await t('TC-SELF-003', 'Patient Self-Registration', 'Self-registration persisted to MongoDB', 'Stored in DB with labId', async () => {
    const p = await db.collection('patients').findOne({ firstName: 'SyntheticSelf' });
    const fileStore = fs.existsSync('E:/git/sarthak-lab/back-end/database/self-registrations.json');
    return { pass: !!p, actual: `in db.patients=${!!p}; JSON file store exists=${fileStore}`, evidence: 'db.patients + back-end/database/self-registrations.json' };
  }, 'back-end/routes/selfRegistration.js:1', 'P1');

  // ---------------- INVENTORY ----------------
  await t('TC-INVT-001', 'Inventory', 'Create inventory item (lab A)', '201', async () => {
    const r = await api('POST', '/api/inventory/items', { token: ctx.A, body: { name: 'AUDIT EDTA Tube', type: 'Reagent', unit: 'pcs', reorderLevel: 10 } });
    ctx.itemA = r.data?.item || r.data?.data || r.data;
    return { pass: [200, 201].includes(r.status), actual: `HTTP ${r.status} ${short(r.data).slice(0, 150)}`, evidence: 'POST /api/inventory/items' };
  }, 'back-end/routes/inventory.js:53');
  await t('TC-INVT-002', 'Inventory', 'Inventory isolated per lab', 'Lab B does not see lab A items', async () => {
    const r = await api('GET', '/api/inventory/items', { token: ctx.B });
    return { pass: !JSON.stringify(r.data).includes('AUDIT EDTA'), actual: `HTTP ${r.status}; sees lab A item=${JSON.stringify(r.data).includes('AUDIT EDTA')}`, evidence: 'GET /api/inventory/items as lab B' };
  }, 'back-end/routes/inventory.js:35', 'P0');
  await t('TC-INVT-003', 'Inventory', 'Add batch & consume stock', 'Batch qty decreases', async () => {
    const id = ctx.itemA?._id;
    const b = await api('POST', `/api/inventory/items/${id}/batches`, { token: ctx.A, body: { batchNo: 'B1', quantity: 50, expiryDate: new Date(Date.now() + 20 * 86400000).toISOString() } });
    const c = await api('POST', '/api/inventory/consume', { token: ctx.A, body: { itemId: id, quantity: 5 } });
    const batches = await db.collection('inventorybatches').find({ item: new ObjectId(id) }).toArray().catch(() => []);
    return { pass: [200, 201].includes(b.status) && [200, 201].includes(c.status), actual: `batch ${b.status}; consume ${c.status} ${short(c.data).slice(0, 120)}; batches=${JSON.stringify(batches.map(x => x.quantity ?? x.qty))}`, evidence: '' };
  }, 'back-end/routes/inventory.js:140');
  await t('TC-INVT-004', 'Inventory', 'Low-stock & expiring-soon endpoints', '200', async () => {
    const a = await api('GET', '/api/inventory/low-stock', { token: ctx.A });
    const b = await api('GET', '/api/inventory/expiring-soon', { token: ctx.A });
    return { pass: a.status === 200 && b.status === 200, actual: `low-stock ${a.status}; expiring ${b.status} ${short(b.data).slice(0, 100)}`, evidence: '' };
  });

  // ---------------- DASHBOARD ----------------
  await t('TC-DASH-001', 'Dashboard', 'Dashboard stats require auth', '401', async () => {
    const r = await api('GET', '/api/dashboard/stats');
    return { pass: r.status === 401, actual: `HTTP ${r.status} ${short(r.data).slice(0, 150)}`, evidence: 'GET /api/dashboard/stats no token' };
  }, 'back-end/routes/dashboard.js:9', 'P1');
  await t('TC-DASH-002', 'Dashboard', 'Dashboard stats scoped to lab', 'Lab B totalPatients counts only lab B', async () => {
    const r = await api('GET', '/api/dashboard/stats', { token: ctx.B });
    const dbAll = await db.collection('patients').countDocuments({});
    const dbB = await db.collection('patients').countDocuments({ labId: ctx.labB._id });
    return { pass: false, status: 'PARTIAL', actual: `HTTP ${r.status}; API: ${short(r.data).slice(0, 160)}; DB all=${dbAll}, lab B=${dbB}`, evidence: 'compare manually' };
  }, 'back-end/routes/dashboard.js:9', 'P1');

  // ---------------- DISABLED USERS ----------------
  await t('TC-AUTH-015', 'Authentication', 'Disabled user cannot log in and existing token is revoked', 'login 401, API 401', async () => {
    await db.collection('users').updateOne({ email: 'adminc@audit.test' }, { $set: { isActive: false } });
    const l = await api('POST', '/api/auth/login', { body: { email: 'adminc@audit.test', password: 'LabC@12345' } });
    const a = await api('GET', '/api/patients/list', { token: ctx.B });
    await db.collection('users').updateOne({ email: 'adminc@audit.test' }, { $set: { isActive: true } });
    return { pass: l.status === 401 && a.status === 401, actual: `login ${l.status} ${short(l.data)}; old token -> ${a.status}`, evidence: 'isActive=false set in test DB' };
  }, 'back-end/middlewares/auth.js:18');
  await t('TC-RBAC-001', 'RBAC', 'LabAdmin cannot invite a SuperAdmin', '403', async () => {
    const r = await api('POST', '/api/auth/invite-user', { token: ctx.A, body: { email: 'escalate@audit.test', firstName: 'Esc', lastName: 'X', role: 'SuperAdmin' } });
    const u = await db.collection('users').findOne({ email: 'escalate@audit.test' });
    return { pass: !u || u.role !== 'SuperAdmin', actual: `HTTP ${r.status}; created role=${u?.role}; labId=${u?.labId}`, evidence: 'POST /api/auth/invite-user role=SuperAdmin' };
  }, 'back-end/routes/auth.js:209', 'P0');
  await t('TC-RBAC-002', 'RBAC', 'LabAdmin cannot register user with SuperAdmin role via /register', '403', async () => {
    const r = await api('POST', '/api/auth/register', { token: ctx.A, body: { email: 'escalate2@audit.test', username: 'esc2', password: 'Esc@12345', firstName: 'E', lastName: 'Y', role: 'SuperAdmin', phone: '9000000011' } });
    const u = await db.collection('users').findOne({ email: 'escalate2@audit.test' });
    return { pass: !u || u.role !== 'SuperAdmin', actual: `HTTP ${r.status}; created role=${u?.role}`, evidence: 'POST /api/auth/register role=SuperAdmin' };
  }, 'back-end/routes/auth.js:32', 'P0');

  const emails = fs.existsSync(path.join(__dirname, '..', 'captured-emails.log')) ? fs.readFileSync(path.join(__dirname, '..', 'captured-emails.log'), 'utf8') : '';
  fs.writeFileSync(path.join(__dirname, 'api-results.json'), JSON.stringify({ results, capturedEmails: emails.split('\n').filter(Boolean) }, null, 2));
  const c = results.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
  console.log('\nSUMMARY', c, 'captured (blocked) emails:', emails.split('\n').filter(Boolean).length);
  await mc.close();
})().catch(e => { console.error('FATAL', e); process.exit(1); });
