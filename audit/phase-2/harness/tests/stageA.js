// Stage A — authentication & emergency security regression tests
const { api, db, login, issueTestToken, suite, short, jwt, closeDb } = require('../lib');
const { SUPER, LABS, world } = require('../fixtures');
const S = suite('stageA');
const t = S.t;

(async () => {
  const d = await db();
  const W = await world();
  const A = W.A;

  // ---- Password reset: enumeration, injection, digest, purpose, single use ----
  await t('A-01', { bug: 'BUG-003', title: 'forgot-password response identical for known/unknown email', expected: 'identical 200' }, async () => {
    const a = await api('POST', '/api/auth/forgot-password', { body: { email: 'nobody@p2.test' } });
    const b = await api('POST', '/api/auth/forgot-password', { body: { email: SUPER.email } });
    return { pass: a.status === 200 && b.status === 200 && short(a.data) === short(b.data), actual: `${a.status} ${short(a.data)} | ${b.status} ${short(b.data)}` };
  });
  await t('A-02', { bug: 'BUG-028', title: 'issued reset token stored as SHA-256 digest with purpose and 15-min expiry', expected: '64-hex digest, purpose=reset, expiry<=15min' }, async () => {
    const u = await d.collection('users').findOne({ email: SUPER.email });
    const mins = (new Date(u.passwordResetExpires) - Date.now()) / 60000;
    return { pass: /^[a-f0-9]{64}$/.test(u.passwordResetToken || '') && u.passwordResetPurpose === 'reset' && mins > 0 && mins <= 15.1, actual: `digestLen=${(u.passwordResetToken || '').length} purpose=${u.passwordResetPurpose} expiresInMin=${mins.toFixed(1)}` };
  });
  await t('A-03', { bug: 'BUG-003', title: 'NoSQL operator token on /reset-password cannot reset SuperAdmin (Phase 1 TC-AUTH-016)', expected: '400; old password still valid; attacker password invalid' }, async () => {
    const r = await api('POST', '/api/auth/reset-password', { body: { token: { $ne: null }, newPassword: 'Hijacked-Pass-123' } });
    const r2 = await api('POST', '/api/auth/reset-password', { body: { token: { $gt: '' }, newPassword: 'Hijacked-Pass-123' } });
    const attacker = await login(SUPER.email, 'Hijacked-Pass-123');
    const legit = await login(SUPER.email, SUPER.password);
    return { pass: r.status === 400 && r2.status === 400 && !attacker && !!legit, actual: `$ne -> ${r.status} ${short(r.data)}; $gt -> ${r2.status}; attacker login=${!!attacker}; legit login=${!!legit}` };
  });
  await t('A-04', { bug: 'BUG-003', title: 'NoSQL operator token on /create-password rejected', expected: '400' }, async () => {
    const r = await api('POST', '/api/auth/create-password', { body: { token: { $ne: null }, newPassword: 'Hijacked-Pass-123' } });
    return { pass: r.status === 400, actual: `${r.status} ${short(r.data)}` };
  });
  await t('A-05', { bug: 'BUG-003', title: 'malformed token types rejected (number, array, short string, uppercase, 65 chars)', expected: 'all 400' }, async () => {
    const vals = [12345, ['a'], 'abc', 'A'.repeat(64), 'a'.repeat(65), true, null];
    const codes = [];
    for (const v of vals) codes.push((await api('POST', '/api/auth/reset-password', { body: { token: v, newPassword: 'Whatever-123!' } })).status);
    return { pass: codes.every(c => c === 400), actual: codes.join(',') };
  });
  await t('A-06', { bug: 'BUG-003', title: 'valid reset token works once; replay rejected', expected: '200 then 400; login with new password' }, async () => {
    const raw = await issueTestToken(LABS.A.admin.email, 'reset');
    const r1 = await api('POST', '/api/auth/reset-password', { body: { token: raw, newPassword: 'LabA-Reset-Pass!2' } });
    const r2 = await api('POST', '/api/auth/reset-password', { body: { token: raw, newPassword: 'LabA-Replay-Pass!3' } });
    const ok = await login(LABS.A.admin.email, 'LabA-Reset-Pass!2');
    const u = await d.collection('users').findOne({ email: LABS.A.admin.email });
    // restore fixture password
    const raw2 = await issueTestToken(LABS.A.admin.email, 'reset');
    await api('POST', '/api/auth/reset-password', { body: { token: raw2, newPassword: LABS.A.admin.password } });
    return { pass: r1.status === 200 && r2.status === 400 && !!ok && !u.passwordResetToken, actual: `first=${r1.status} replay=${r2.status} ${short(r2.data)} newLogin=${!!ok} tokenClearedAfterUse=${!u.passwordResetToken}` };
  });
  await t('A-07', { bug: 'BUG-003', title: 'token purpose binding (invite token not usable for reset and vice versa)', expected: '400 both' }, async () => {
    const inv = await issueTestToken(LABS.A.admin.email, 'invite');
    const r1 = await api('POST', '/api/auth/reset-password', { body: { token: inv, newPassword: 'Cross-Purpose-1!' } });
    const rst = await issueTestToken(LABS.A.admin.email, 'reset');
    const r2 = await api('POST', '/api/auth/create-password', { body: { token: rst, newPassword: 'Cross-Purpose-1!' } });
    await d.collection('users').updateOne({ email: LABS.A.admin.email }, { $unset: { passwordResetToken: 1, passwordResetPurpose: 1, passwordResetExpires: 1 } });
    return { pass: r1.status === 400 && r2.status === 400, actual: `invite@reset=${r1.status} reset@create=${r2.status}` };
  });
  await t('A-08', { bug: 'BUG-003', title: 'expired token rejected', expected: '400' }, async () => {
    const raw = await issueTestToken(LABS.A.admin.email, 'reset', -1000);
    const r = await api('POST', '/api/auth/reset-password', { body: { token: raw, newPassword: 'Expired-Pass-1!' } });
    return { pass: r.status === 400, actual: `${r.status}` };
  });
  await t('A-09', { bug: 'BUG-003', title: 'legacy plaintext token (pre-Phase-2 format) no longer accepted', expected: '400' }, async () => {
    const legacy = 'a'.repeat(40);
    await d.collection('users').updateOne({ email: LABS.A.admin.email }, { $set: { passwordResetToken: legacy, passwordResetExpires: new Date(Date.now() + 600000) } });
    const r = await api('POST', '/api/auth/reset-password', { body: { token: legacy, newPassword: 'Legacy-Pass-123!' } });
    await d.collection('users').updateOne({ email: LABS.A.admin.email }, { $unset: { passwordResetToken: 1, passwordResetExpires: 1 } });
    return { pass: r.status === 400, actual: `${r.status}` };
  });
  await t('A-10', { bug: 'BUG-003', title: 'weak new password rejected on reset', expected: '400' }, async () => {
    const raw = await issueTestToken(LABS.A.admin.email, 'reset');
    const r = await api('POST', '/api/auth/reset-password', { body: { token: raw, newPassword: 'short' } });
    const u = await d.collection('users').findOne({ email: LABS.A.admin.email });
    await d.collection('users').updateOne({ email: LABS.A.admin.email }, { $unset: { passwordResetToken: 1, passwordResetPurpose: 1, passwordResetExpires: 1 } });
    return { pass: r.status === 400 && !!u.passwordResetToken, actual: `${r.status} ${short(r.data)}; token preserved (not consumed by invalid request)=${!!u.passwordResetToken}` };
  });

  // ---- Removed endpoints ----
  await t('A-11', { bug: 'BUG-004', title: 'unauthenticated /reset-admin-password removed (Phase 1 TC-AUTH-014)', expected: '410, no password change' }, async () => {
    const before = (await d.collection('users').findOne({ email: SUPER.email })).password;
    const r1 = await api('POST', '/api/auth/reset-admin-password', { body: { newPassword: 'Pwned-Pass-123' } });
    const r2 = await api('POST', '/api/auth/reset-admin-password', { body: { newPassword: 'Pwned-Pass-123', adminKey: 'EMERGENCY_RESET_2024' } });
    const after = (await d.collection('users').findOne({ email: SUPER.email })).password;
    return { pass: r1.status === 410 && r2.status === 410 && before === after, actual: `noKey=${r1.status} literalKey=${r2.status} hashUnchanged=${before === after}` };
  });
  await t('A-12', { bug: 'BUG-015', title: 'public /users-open and /__routes removed (Phase 1 TC-AUTH-017)', expected: '410 / 404, no user data' }, async () => {
    const r1 = await api('GET', '/api/auth/users-open');
    const r2 = await api('GET', '/api/auth/__routes');
    return { pass: r1.status === 410 && [401, 404].includes(r2.status) && !JSON.stringify(r1.data).includes('@p2.test'), actual: `users-open=${r1.status} __routes=${r2.status}` };
  });
  await t('A-13', { bug: 'BUG-017', title: 'GET /users never returns token/password material', expected: 'no passwordResetToken/password fields' }, async () => {
    await issueTestToken(LABS.A.admin.email, 'reset');
    const r = await api('GET', '/api/auth/users', { token: W.superToken });
    const s = JSON.stringify(r.data);
    await d.collection('users').updateOne({ email: LABS.A.admin.email }, { $unset: { passwordResetToken: 1, passwordResetPurpose: 1, passwordResetExpires: 1 } });
    return { pass: r.status === 200 && !/passwordResetToken|"password"/.test(s), actual: `${r.status} users=${(r.data.users || []).length} containsTokenField=${s.includes('passwordResetToken')} containsPassword=${s.includes('"password"')}` };
  });

  // ---- Role escalation ----
  for (const role of ['SuperAdmin', 'LabAdmin', 'Admin']) {
    await t(`A-14-${role}`, { bug: 'BUG-017', title: `LabAdmin cannot invite/register role ${role}`, expected: '403 both, no user created' }, async () => {
      const e1 = `esc-inv-${role.toLowerCase()}@p2.test`, e2 = `esc-reg-${role.toLowerCase()}@p2.test`;
      const r1 = await api('POST', '/api/auth/invite-user', { token: A.token, body: { email: e1, role, firstName: 'E', phone: '93' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') } });
      const r2 = await api('POST', '/api/auth/register', { token: A.token, body: { email: e2, role, firstName: 'E', password: 'Escalate-Pass-1!', phone: '94' + String(Math.floor(Math.random() * 1e8)).padStart(8, '0') } });
      const n = await d.collection('users').countDocuments({ email: { $in: [e1, e2] } });
      return { pass: r1.status === 403 && r2.status === 403 && n === 0, actual: `invite=${r1.status} register=${r2.status} created=${n}` };
    });
  }
  await t('A-15', { bug: 'BUG-017', title: '/register no longer returns a session token for the created user', expected: '201 without token' }, async () => {
    const email = 'reg-staff@p2.test';
    await d.collection('users').deleteOne({ email });
    const r = await api('POST', '/api/auth/register', { token: A.token, body: { email, role: 'Receptionist', firstName: 'Reg', password: 'Reg-Staff-Pass-1!', phone: '9500000001' } });
    return { pass: r.status === 201 && !r.data.token, actual: `${r.status} tokenReturned=${!!r.data.token}` };
  });

  // ---- JWT ----
  const superDoc = await d.collection('users').findOne({ email: SUPER.email });
  await t('A-16', { bug: 'BUG-033', title: 'token forged with former hardcoded fallback secret rejected', expected: '403' }, async () => {
    const forged = jwt.sign({ userId: String(superDoc._id), role: 'SuperAdmin' }, 'hospital_management_secret_key_2025_secure_token');
    const r1 = await api('GET', '/api/lab-management/labs', { token: forged });
    const r2 = await api('GET', '/api/auth/profile', { token: forged });
    const r3 = await api('GET', '/api/settings/me/lab', { token: forged });
    return { pass: [r1, r2, r3].every(r => r.status === 403 || r.status === 401), actual: `${r1.status},${r2.status},${r3.status}` };
  });
  await t('A-17', { bug: 'BUG-033', title: 'expired and tampered tokens rejected', expected: '401/403' }, async () => {
    const exp = jwt.sign({ userId: String(superDoc._id), role: 'SuperAdmin', exp: Math.floor(Date.now() / 1000) - 10 }, process.env.JWT_SECRET);
    const tam = W.superToken.slice(0, -2) + (W.superToken.endsWith('a') ? 'bb' : 'aa');
    const r1 = await api('GET', '/api/auth/profile', { token: exp });
    const r2 = await api('GET', '/api/auth/profile', { token: tam });
    return { pass: [401, 403].includes(r1.status) && [401, 403].includes(r2.status), actual: `expired=${r1.status} tampered=${r2.status}` };
  });
  await t('A-18', { bug: 'RBAC-007', title: 'deactivated user token rejected by /api/auth/* (local verifier now checks DB)', expected: '401' }, async () => {
    const tok = W.staff.recA;
    await d.collection('users').updateOne({ email: 'recep-a@p2.test' }, { $set: { isActive: false } });
    const r = await api('GET', '/api/auth/profile', { token: tok });
    const l = await api('POST', '/api/auth/login', { body: { email: 'recep-a@p2.test', password: 'Recep-A-Pass!12' } });
    await d.collection('users').updateOne({ email: 'recep-a@p2.test' }, { $set: { isActive: true } });
    return { pass: r.status === 401 && l.status === 401, actual: `profile=${r.status} login=${l.status} ${short(l.data)}` };
  });
  await t('A-19', { bug: 'BUG-003', title: 'login does not disclose deactivated state without the correct password', expected: 'identical 401 "Invalid credentials"' }, async () => {
    await d.collection('users').updateOne({ email: 'recep-a@p2.test' }, { $set: { isActive: false } });
    const r = await api('POST', '/api/auth/login', { body: { email: 'recep-a@p2.test', password: 'wrong-password' } });
    await d.collection('users').updateOne({ email: 'recep-a@p2.test' }, { $set: { isActive: true } });
    return { pass: r.status === 401 && short(r.data).includes('Invalid credentials'), actual: `${r.status} ${short(r.data)}` };
  });
  await t('A-20', { bug: 'BUG-003', title: 'login NoSQL injection and $-key body stripped', expected: '400/401' }, async () => {
    const r1 = await api('POST', '/api/auth/login', { body: { email: { $ne: null }, password: { $ne: null } } });
    const r2 = await api('POST', '/api/auth/login', { body: { email: SUPER.email, password: { $gt: '' } } });
    return { pass: [400, 401].includes(r1.status) && [400, 401].includes(r2.status), actual: `${r1.status},${r2.status}` };
  });
  await t('A-21', { bug: 'BUG-003', title: 'login rate limited (11th attempt in window)', expected: '429' }, async () => {
    const codes = [];
    for (let i = 0; i < 11; i++) codes.push((await api('POST', '/api/auth/login', { body: { email: 'ratelimit@p2.test', password: 'x' } })).status);
    return { pass: codes[10] === 429 && codes.slice(0, 10).every(c => c === 401), actual: codes.join(',') };
  });
  await t('A-22', { bug: 'BUG-003', title: 'forgot-password rate limited per email (6th request/hour)', expected: '429' }, async () => {
    const codes = [];
    for (let i = 0; i < 6; i++) codes.push((await api('POST', '/api/auth/forgot-password', { body: { email: 'rl-forgot@p2.test' } })).status);
    return { pass: codes[5] === 429, actual: codes.join(',') };
  });
  await t('A-23', { bug: 'BUG-003', title: 'request-reset-approval constant response', expected: 'identical' }, async () => {
    const a = await api('POST', '/api/auth/request-reset-approval', { body: { email: 'nobody2@p2.test' } });
    const b = await api('POST', '/api/auth/request-reset-approval', { body: { email: 'tech-a@p2.test' } });
    return { pass: a.status === b.status && short(a.data) === short(b.data), actual: `${a.status} ${short(a.data)} | ${b.status} ${short(b.data)}` };
  });
  await t('A-24', { bug: 'BUG-016/045', title: 'no default Pathology/Admin users seeded at startup', expected: '0 lab-less Pathology/Admin users' }, async () => {
    const n = await d.collection('users').countDocuments({ role: { $in: ['Pathology', 'Admin'] }, $or: [{ labId: null }, { labId: { $exists: false } }] });
    return { pass: n === 0, actual: `lab-less Pathology/Admin users=${n}` };
  });
  await t('A-25', { bug: '-', title: 'change-password enforces active user + password policy', expected: '400 for weak, 200 for strong' }, async () => {
    const tok = W.staff.techA;
    const r1 = await api('PUT', '/api/auth/change-password', { token: tok, body: { currentPassword: 'Tech-A-Pass!123', newPassword: 'x' } });
    const r2 = await api('PUT', '/api/auth/change-password', { token: tok, body: { currentPassword: 'Tech-A-Pass!123', newPassword: 'Tech-A-Pass!123' } });
    return { pass: r1.status === 400 && r2.status === 200, actual: `weak=${r1.status} strong=${r2.status}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error('FATAL', e); S.save(); await closeDb(); process.exit(1); });
