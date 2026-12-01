// Synthetic multi-lab fixtures (clearly labelled test data; *.p2.test domains).
const { api, db, login, issueTestToken } = require('./lib');

const SUPER = { email: 'super@p2.test', password: 'P2-Super-Admin-Pass!1' };
const LABS = {
  A: { labName: 'P2 Synthetic Lab A', email: 'lab-a@p2.test', phone: '9200000001', admin: { email: 'admin-a@p2.test', phone: '9200000011', password: 'LabA-Admin-Pass!1' } },
  B: { labName: 'P2 Synthetic Lab B', email: 'lab-b@p2.test', phone: '9200000002', admin: { email: 'admin-b@p2.test', phone: '9200000012', password: 'LabB-Admin-Pass!1' } },
};
const STAFF = {
  // role, lab
  techA: { email: 'tech-a@p2.test', phone: '9200000021', role: 'Technician', lab: 'A', password: 'Tech-A-Pass!123' },
  pathA: { email: 'patho-a@p2.test', phone: '9200000022', role: 'Pathology', lab: 'A', password: 'Path-A-Pass!123' },
  recA: { email: 'recep-a@p2.test', phone: '9200000023', role: 'Receptionist', lab: 'A', password: 'Recep-A-Pass!12' },
  techB: { email: 'tech-b@p2.test', phone: '9200000031', role: 'Technician', lab: 'B', password: 'Tech-B-Pass!123' },
};

async function superToken() { return login(SUPER.email, SUPER.password); }

async function ensureLab(key) {
  const L = LABS[key];
  const d = await db();
  let lab = await d.collection('labs').findOne({ email: L.email });
  if (!lab) {
    const r = await api('POST', '/api/lab-management/register', { body: { labName: L.labName, email: L.email, phone: L.phone, address: 'Synthetic', city: 'Testcity', state: 'TS', pincode: '000000', adminFirstName: 'Admin', adminLastName: key, adminEmail: L.admin.email, adminPhone: L.admin.phone } });
    if (![200, 201].includes(r.status)) throw new Error('lab register failed ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
    lab = await d.collection('labs').findOne({ email: L.email });
  }
  if (lab.approvalStatus !== 'approved') {
    const st = await superToken();
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: st, body: {} });
    if (r.status !== 200) throw new Error('approve failed ' + r.status + ' ' + JSON.stringify(r.data).slice(0, 200));
    lab = await d.collection('labs').findOne({ _id: lab._id });
  }
  let tok = await login(L.admin.email, L.admin.password);
  if (!tok) {
    const raw = await issueTestToken(L.admin.email, 'invite', 24 * 3600 * 1000);
    const c = await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: L.admin.password } });
    if (c.status !== 200) throw new Error('create-password failed ' + c.status + JSON.stringify(c.data));
    tok = await login(L.admin.email, L.admin.password);
  }
  return { lab, token: tok };
}

async function ensureStaff(key, adminToken) {
  const S = STAFF[key];
  let tok = await login(S.email, S.password);
  if (tok) return tok;
  const d = await db();
  if (!(await d.collection('users').findOne({ email: S.email }))) {
    const r = await api('POST', '/api/auth/invite-user', { token: adminToken, body: { email: S.email, role: S.role, firstName: S.role, lastName: S.lab, phone: S.phone } });
    if (r.status !== 201) throw new Error(`invite ${key} failed ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
  }
  const raw = await issueTestToken(S.email, 'invite', 24 * 3600 * 1000);
  const c = await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: S.password } });
  if (c.status !== 200) throw new Error(`create-password ${key} failed ${c.status}`);
  return login(S.email, S.password);
}

async function world() {
  const A = await ensureLab('A');
  const B = await ensureLab('B');
  const st = await superToken();
  const staff = {};
  for (const k of Object.keys(STAFF)) staff[k] = await ensureStaff(k, STAFF[k].lab === 'A' ? A.token : B.token);
  return { A, B, superToken: st, staff };
}

module.exports = { SUPER, LABS, STAFF, superToken, ensureLab, ensureStaff, world };
