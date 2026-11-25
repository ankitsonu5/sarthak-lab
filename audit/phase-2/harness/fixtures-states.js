// Synthetic labs in each lifecycle state (pending / rejected / suspended / expired) for gate testing.
// Tokens for blocked labs are minted with the TEST secret to simulate a session that was issued before the
// lab changed state (login itself is refused for those labs, which is tested separately).
const { api, db, login, issueTestToken, jwt } = require('./lib');
const { superToken } = require('./fixtures');

const STATE_LABS = {
  C: { state: 'pending', labName: 'P2 Synthetic Lab C (pending)', email: 'lab-c@p2.test', phone: '9200000003', admin: { email: 'admin-c@p2.test', phone: '9200000013', password: 'LabC-Admin-Pass!1' } },
  D: { state: 'rejected', labName: 'P2 Synthetic Lab D (rejected)', email: 'lab-d@p2.test', phone: '9200000004', admin: { email: 'admin-d@p2.test', phone: '9200000014', password: 'LabD-Admin-Pass!1' } },
  E: { state: 'suspended', labName: 'P2 Synthetic Lab E (suspended)', email: 'lab-e@p2.test', phone: '9200000005', admin: { email: 'admin-e@p2.test', phone: '9200000015', password: 'LabE-Admin-Pass!1' } },
  F: { state: 'expired', labName: 'P2 Synthetic Lab F (expired)', email: 'lab-f@p2.test', phone: '9200000006', admin: { email: 'admin-f@p2.test', phone: '9200000016', password: 'LabF-Admin-Pass!1' } },
};

function mint(user) {
  return jwt.sign({ userId: String(user._id), role: user.role, labId: user.labId ? String(user.labId) : undefined }, process.env.JWT_SECRET, { expiresIn: '1h' });
}

async function ensureStateLab(key, st) {
  const L = STATE_LABS[key];
  const d = await db();
  let lab = await d.collection('labs').findOne({ email: L.email });
  if (!lab) {
    const r = await api('POST', '/api/lab-management/register', { body: { labName: L.labName, email: L.email, phone: L.phone, address: 'Synthetic', city: 'Testcity', state: 'TS', pincode: '000000', adminFirstName: 'Admin', adminLastName: key, adminEmail: L.admin.email, adminPhone: L.admin.phone } });
    if (r.status !== 201) throw new Error(`register ${key} failed ${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
    lab = await d.collection('labs').findOne({ email: L.email });
  }
  let admin = await d.collection('users').findOne({ email: L.admin.email });
  if (!admin.isActive) {
    const raw = await issueTestToken(L.admin.email, 'invite', 24 * 3600 * 1000);
    const c = await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: L.admin.password } });
    if (c.status !== 200) throw new Error(`create-password ${key} failed ${c.status} ${JSON.stringify(c.data)}`);
    admin = await d.collection('users').findOne({ email: L.admin.email });
  }
  st = st || await superToken();
  if (L.state === 'rejected' && lab.approvalStatus === 'pending') {
    await api('PUT', `/api/lab-management/labs/${lab._id}/reject`, { token: st, body: { reason: 'Synthetic rejection for testing' } });
  }
  if ((L.state === 'suspended' || L.state === 'expired') && lab.approvalStatus === 'pending') {
    await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: st, body: {} });
  }
  if (L.state === 'suspended') {
    lab = await d.collection('labs').findOne({ _id: lab._id });
    if (lab.approvalStatus === 'approved') await api('PUT', `/api/lab-management/labs/${lab._id}/suspend`, { token: st, body: { reason: 'Synthetic suspension for testing' } });
  }
  if (L.state === 'expired') {
    // Simulate the passage of time: trial ended yesterday (direct DB edit on the disposable test DB only)
    const past = new Date(Date.now() - 24 * 3600 * 1000);
    await d.collection('labs').updateOne({ _id: lab._id }, { $set: { trialEndsAt: past, subscriptionEndsAt: past } });
  }
  lab = await d.collection('labs').findOne({ _id: lab._id });
  return { key, lab, admin, token: mint(admin) };
}

async function stateWorld() {
  const out = {};
  const st = await superToken();
  for (const k of Object.keys(STATE_LABS)) out[k] = await ensureStateLab(k, st);
  return out;
}

module.exports = { STATE_LABS, ensureStateLab, stateWorld, mint };
