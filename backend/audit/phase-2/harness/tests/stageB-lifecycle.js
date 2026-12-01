// Stage B — lab approval & subscription lifecycle (BUG-018 / BUG-020).
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-lifecycle.js
const { api, db, suite, closeDb, issueTestToken, login, jwt } = require('../lib');
const { superToken } = require('../fixtures');

const S = suite('stageB-lifecycle');
const T = (id, title, fn) => S.t(id, { title, area: 'lab-lifecycle' }, fn);
const n = Date.now().toString().slice(-7);
const L = { labName: `P2 Lifecycle Lab ${n}`, email: `lab-lc-${n}@p2.test`, phone: `95${n}1`.slice(0, 10), admin: { email: `admin-lc-${n}@p2.test`, phone: `96${n}2`.slice(0, 10), password: 'Lifecycle-Admin-Pass!1' } };
const mint = (u) => jwt.sign({ userId: String(u._id), role: u.role, labId: String(u.labId) }, process.env.JWT_SECRET, { expiresIn: '1h' });

(async () => {
  const d = await db();
  const st = await superToken();
  let lab; let admin; let tok;

  await T('B-L-01', 'new lab registration => pending approval, no trial dates, subscription pending', async () => {
    const r = await api('POST', '/api/lab-management/register', { body: { labName: L.labName, email: L.email, phone: L.phone, adminFirstName: 'Life', adminLastName: 'Cycle', adminEmail: L.admin.email, adminPhone: L.admin.phone } });
    lab = await d.collection('labs').findOne({ email: L.email });
    return { pass: r.status === 201 && lab.approvalStatus === 'pending' && lab.subscriptionStatus === 'pending' && !lab.trialEndsAt && !lab.subscriptionEndsAt && /pending approval/i.test(r.data.message),
      actual: `status=${r.status} approval=${lab.approvalStatus} subscription=${lab.subscriptionStatus} trialEndsAt=${lab.trialEndsAt || 'none'} msg="${String(r.data.message).slice(0, 90)}"` };
  });

  await T('B-L-02', 'pending lab: admin can set password but cannot log in (403) and API access is blocked even with a valid token', async () => {
    const raw = await issueTestToken(L.admin.email, 'invite', 3600e3);
    const c = await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: L.admin.password } });
    const lg = await api('POST', '/api/auth/login', { body: { email: L.admin.email, password: L.admin.password } });
    admin = await d.collection('users').findOne({ email: L.admin.email });
    tok = mint(admin);
    const pat = await api('GET', '/api/patients/list', { token: tok });
    const myLab = await api('GET', '/api/lab-management/my-lab', { token: tok });
    return { pass: c.status === 200 && lg.status === 403 && pat.status === 403 && pat.data.code === 'LAB_NOT_APPROVED' && myLab.status === 200,
      actual: `create-password=${c.status} login=${lg.status} patients=${pat.status}:${pat.data.code} my-lab (status-exempt)=${myLab.status}` };
  });

  await T('B-L-03', 'only SuperAdmin can approve (LabAdmin of another lab => 403)', async () => {
    const other = await login('admin-a@p2.test', 'LabA-Admin-Pass!1');
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: other, body: {} });
    const after = await d.collection('labs').findOne({ _id: lab._id });
    return { pass: r.status === 403 && after.approvalStatus === 'pending', actual: `LabAdmin approve=${r.status} approval=${after.approvalStatus}` };
  });

  let trialEnd1;
  await T('B-L-04', 'SuperAdmin approval starts the trial (trialEndsAt ≈ now + LAB_TRIAL_DAYS) and is audited', async () => {
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: st, body: {} });
    const a = await d.collection('labs').findOne({ _id: lab._id });
    trialEnd1 = a.trialEndsAt;
    const days = (new Date(a.trialEndsAt) - Date.now()) / 864e5;
    const audit = await d.collection('auditlogs').findOne({ labId: lab._id, action: 'APPROVE' });
    const lg = await api('POST', '/api/auth/login', { body: { email: L.admin.email, password: L.admin.password } });
    tok = lg.data.token;
    const pat = await api('GET', '/api/patients/list', { token: tok });
    return { pass: r.status === 200 && a.approvalStatus === 'approved' && a.subscriptionStatus === 'active' && days > 9.9 && days <= 10.01 && !!audit && String(audit.by.userId).length > 0 && lg.status === 200 && pat.status === 200,
      actual: `approve=${r.status} approval=${a.approvalStatus} sub=${a.subscriptionStatus} trialDays=${days.toFixed(3)} approvedBy=${!!a.approvedBy} audit=${!!audit} login=${lg.status} patients=${pat.status}` };
  });

  await T('B-L-04b', 'approval seeds the default billing category heads for the new lab only (so non-admin billing staff are not blocked)', async () => {
    const own = await d.collection('categoryheads').countDocuments({ labId: lab._id });
    const names = (await d.collection('categoryheads').find({ labId: lab._id }).toArray()).map((c) => c.categoryName);
    return { pass: own === 13 && names.includes('PATHOLOGY') && new Set(names).size === names.length, actual: `category heads in new lab=${own} hasPATHOLOGY=${names.includes('PATHOLOGY')} unique=${new Set(names).size === names.length}` };
  });

  await T('B-L-05', 'repeated approval does not restart or extend the trial', async () => {
    await new Promise((r) => setTimeout(r, 50));
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: st, body: {} });
    const a = await d.collection('labs').findOne({ _id: lab._id });
    return { pass: r.status === 404 && String(a.trialEndsAt) === String(trialEnd1), actual: `second approve=${r.status} trialEndsAt unchanged=${String(a.trialEndsAt) === String(trialEnd1)}` };
  });

  await T('B-L-06', 'suspend requires a reason; suspension blocks login and all operational API access immediately (audited)', async () => {
    const noReason = await api('PUT', `/api/lab-management/labs/${lab._id}/suspend`, { token: st, body: {} });
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/suspend`, { token: st, body: { reason: 'Synthetic: unpaid invoice test' } });
    const pat = await api('GET', '/api/patients/list', { token: tok });
    const lg = await api('POST', '/api/auth/login', { body: { email: L.admin.email, password: L.admin.password } });
    const audit = await d.collection('auditlogs').findOne({ labId: lab._id, action: 'SUSPEND' });
    const self = await api('PUT', `/api/lab-management/labs/${lab._id}/reactivate`, { token: tok, body: {} });
    return { pass: noReason.status === 400 && r.status === 200 && pat.status === 403 && pat.data.code === 'LAB_SUSPENDED' && lg.status === 403 && !!audit && self.status === 403,
      actual: `no reason=${noReason.status} suspend=${r.status} existing session patients=${pat.status}:${pat.data.code} login=${lg.status} audit=${!!audit} self-reactivate=${self.status}` };
  });

  await T('B-L-07', 'reactivation restores access without restarting or extending the trial; repeated reactivation is a no-op (audited)', async () => {
    const r = await api('PUT', `/api/lab-management/labs/${lab._id}/reactivate`, { token: st, body: {} });
    const again = await api('PUT', `/api/lab-management/labs/${lab._id}/reactivate`, { token: st, body: {} });
    const a = await d.collection('labs').findOne({ _id: lab._id });
    const pat = await api('GET', '/api/patients/list', { token: tok });
    const audit = await d.collection('auditlogs').countDocuments({ labId: lab._id, action: 'REACTIVATE' });
    return { pass: r.status === 200 && again.status === 404 && a.approvalStatus === 'approved' && String(a.trialEndsAt) === String(trialEnd1) && !a.suspensionReason && pat.status === 200 && audit === 1,
      actual: `reactivate=${r.status} again=${again.status} approval=${a.approvalStatus} trial unchanged=${String(a.trialEndsAt) === String(trialEnd1)} patients=${pat.status} audits=${audit}` };
  });

  await T('B-L-08', 'subscription expiry (trial end passed) blocks operational APIs; renewal endpoints and account self-service remain reachable', async () => {
    const past = new Date(Date.now() - 3600e3);
    await d.collection('labs').updateOne({ _id: lab._id }, { $set: { trialEndsAt: past, subscriptionEndsAt: past } });
    const pat = await api('GET', '/api/patients/list', { token: tok });
    const plans = await api('GET', '/api/subscription-plans', { token: tok });
    const hist = await api('GET', '/api/payments/history', { token: tok });
    const prof = await api('GET', '/api/auth/profile', { token: tok });
    const info = await api('GET', '/api/settings/subscription-info', { token: tok });
    const lg = await api('POST', '/api/auth/login', { body: { email: L.admin.email, password: L.admin.password } });
    return { pass: pat.status === 403 && pat.data.code === 'SUBSCRIPTION_INACTIVE' && plans.status === 200 && hist.status !== 403 && prof.status === 200 && info.status === 200 && lg.status === 200,
      actual: `patients=${pat.status}:${pat.data.code} plans=${plans.status} payments/history=${hist.status} profile=${prof.status} subscription-info=${info.status} login(allowed, to renew)=${lg.status}` };
  });

  await T('B-L-09', 'rejection: pending lab rejected with reason (audited); login refused; cannot be approved afterwards via approve endpoint', async () => {
    const m = Date.now().toString().slice(-7);
    const r0 = await api('POST', '/api/lab-management/register', { body: { labName: `P2 Reject Lab ${m}`, email: `lab-rj-${m}@p2.test`, phone: `97${m}1`.slice(0, 10), adminFirstName: 'Rej', adminEmail: `admin-rj-${m}@p2.test`, adminPhone: `98${m}2`.slice(0, 10) } });
    const lb = await d.collection('labs').findOne({ email: `lab-rj-${m}@p2.test` });
    const r = await api('PUT', `/api/lab-management/labs/${lb._id}/reject`, { token: st, body: { reason: 'Synthetic: incomplete documents' } });
    const ap = await api('PUT', `/api/lab-management/labs/${lb._id}/approve`, { token: st, body: {} });
    const a = await d.collection('labs').findOne({ _id: lb._id });
    const audit = await d.collection('auditlogs').findOne({ labId: lb._id, action: 'REJECT' });
    return { pass: r0.status === 201 && r.status === 200 && ap.status === 404 && a.approvalStatus === 'rejected' && !a.trialEndsAt && !!audit,
      actual: `register=${r0.status} reject=${r.status} approve-after-reject=${ap.status} approval=${a.approvalStatus} trial=${a.trialEndsAt || 'none'} audit=${!!audit}` };
  });

  await T('B-L-10', 'SuperAdmin platform functions still work: list labs, lab profile with per-lab aggregate counts, expiring trials', async () => {
    const labs = await api('GET', '/api/lab-management/labs', { token: st });
    const labA = await d.collection('labs').findOne({ email: 'lab-a@p2.test' });
    const prof = await api('GET', `/api/lab-management/labs/${labA._id}`, { token: st });
    const exp = await api('GET', '/api/lab-management/expiring-trials', { token: st });
    const dbPatA = await d.collection('patients').countDocuments({ labId: labA._id });
    const tp = prof.data.lab && prof.data.lab.totalPatients;
    return { pass: labs.status === 200 && prof.status === 200 && tp === dbPatA && exp.status === 200,
      actual: `labs=${labs.status} (${(labs.data.labs || []).length}) profile=${prof.status} totalPatients=${tp} (db for lab A=${dbPatA}, all labs=${await d.collection('patients').countDocuments({})}) expiring=${exp.status}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
