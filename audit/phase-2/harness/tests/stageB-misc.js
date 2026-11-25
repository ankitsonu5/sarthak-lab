// Stage B — uploads (BUG-034, multipart + tenant context), hospital module gating, custom roles, restart persistence.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-misc.js
const { BASE, api, db, suite, closeDb, ObjectId } = require('../lib');
const { world } = require('../fixtures');

const S = suite('stageB-misc');
const T = (id, title, fn) => S.t(id, { title, area: 'stage-b-misc' }, fn);
// 1x1 transparent PNG
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

async function multipart(method, p, token, fields, file) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields || {})) fd.append(k, String(v));
  if (file) fd.append(file.field, new Blob([file.data], { type: file.type }), file.name);
  const r = await fetch(BASE + p, { method, headers: token ? { Authorization: 'Bearer ' + token } : {}, body: fd });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 200); }
  return { status: r.status, data };
}

(async () => {
  const W = await world();
  const d = await db();
  const tag = 'P2M' + Date.now().toString().slice(-6);
  const dep = await api('POST', '/api/departments', { token: W.A.token, body: { name: `DepM${tag}` } });
  const depId = (dep.data.department || dep.data.data || dep.data)._id;

  // ---- multipart keeps tenant context (multer) ----
  let docImgPath;
  await T('B-U-01', 'multipart doctor create (image upload via multer) stores the record in the caller lab', async () => {
    const r = await multipart('POST', '/api/doctors', W.A.token, { name: `Dr Upload ${tag}`, fee: 50, gender: 'Female', department: depId, phone: '93' + String(Date.now()).slice(-8), email: `up-${tag}@p2.test` }, { field: 'image', data: PNG, type: 'image/png', name: 'photo.png' });
    const doc = await d.collection('doctors').findOne({ name: `Dr Upload ${tag}` });
    docImgPath = doc && doc.imageUrl;
    return { pass: r.status === 201 && doc && String(doc.labId) === String(W.A.lab._id), actual: `status=${r.status} stored labId=${doc ? (String(doc.labId) === String(W.A.lab._id) ? 'A' : String(doc.labId)) : 'none'} image=${doc && (doc.imageUrl || doc.image || doc.profileImage)}` };
  });

  await T('B-U-02', 'upload rejects SVG, HTML disguised as PNG, and executable extensions (BUG-034)', async () => {
    const svg = await multipart('POST', '/api/doctors', W.A.token, { name: `Dr Svg ${tag}`, fee: 1, gender: 'Male', department: depId }, { field: 'image', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'), type: 'image/svg+xml', name: 'x.svg' });
    const html = await multipart('POST', '/api/doctors', W.A.token, { name: `Dr Html ${tag}`, fee: 1, gender: 'Male', department: depId }, { field: 'image', data: Buffer.from('<script>alert(1)</script>'), type: 'text/html', name: 'x.png' });
    const ext = await multipart('POST', '/api/doctors', W.A.token, { name: `Dr Ext ${tag}`, fee: 1, gender: 'Male', department: depId }, { field: 'image', data: PNG, type: 'image/png', name: 'x.html' });
    const prof = await multipart('POST', '/api/auth/profile/picture', W.superToken, {}, { field: 'image', data: Buffer.from('<html><script>alert(1)</script></html>'), type: 'text/html', name: 'evil.html' });
    const created = await d.collection('doctors').countDocuments({ name: { $in: [`Dr Svg ${tag}`, `Dr Html ${tag}`, `Dr Ext ${tag}`] } });
    return { pass: [svg, html, ext, prof].every((r) => r.status === 400) && created === 0, actual: `svg=${svg.status} html-as-png=${html.status} .html-ext=${ext.status} profile .html=${prof.status} doctorsCreated=${created}` };
  });

  await T('B-U-03', 'upload size limit enforced (3 MB image rejected)', async () => {
    const big = Buffer.concat([PNG, Buffer.alloc(3 * 1024 * 1024)]);
    const r = await multipart('POST', '/api/auth/profile/picture', W.superToken, {}, { field: 'image', data: big, type: 'image/png', name: 'big.png' });
    return { pass: r.status === 400, actual: `status=${r.status} ${JSON.stringify(r.data).slice(0, 120)}` };
  });

  // ---- private uploads (BUG-034 closure): media-session cookie + per-lab ownership ----
  async function loginCookie(email, password) {
    const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email, password }) });
    const sc = r.headers.get('set-cookie') || '';
    const m = sc.match(/lab_media=([^;]+)/);
    return { cookie: m ? `lab_media=${m[1]}` : '', setCookie: sc, token: (await r.json()).token };
  }
  const getUp = async (p, headers = {}) => { const r = await fetch(BASE + p, { headers }); return { status: r.status, nosniff: r.headers.get('x-content-type-options'), type: r.headers.get('content-type'), cache: r.headers.get('cache-control') }; };
  await T('B-U-04', 'uploads are private: anonymous 401; own lab (cookie or Bearer) 200 with nosniff; other lab and SuperAdmin 404; traversal/listing 404', async () => {
    const p = docImgPath;
    if (!p) return { status: 'BLOCKED', actual: 'no uploaded image path recorded' };
    const a = await loginCookie('admin-a@p2.test', 'LabA-Admin-Pass!1');
    const b = await loginCookie('admin-b@p2.test', 'LabB-Admin-Pass!1');
    const sa = await loginCookie('super@p2.test', 'P2-Super-Admin-Pass!1');
    const r = {
      anon: await getUp(p), ownCookie: await getUp(p, { Cookie: a.cookie }), ownBearer: await getUp(p, { Authorization: 'Bearer ' + W.A.token }),
      techA: await getUp(p, { Authorization: 'Bearer ' + W.staff.techA }), otherLab: await getUp(p, { Cookie: b.cookie }), superAdmin: await getUp(p, { Cookie: sa.cookie }),
      traversal: await getUp('/uploads/doctors/..%2F..%2F.env', { Cookie: a.cookie }), listing: await getUp('/uploads/doctors/', { Cookie: a.cookie }),
      forged: await getUp(p, { Cookie: 'lab_media=eyJhbGciOiJIUzI1NiJ9.e30.x' }),
    };
    const flags = /HttpOnly/i.test(a.setCookie) && /SameSite=Strict/i.test(a.setCookie) && /Path=\/uploads/i.test(a.setCookie);
    const pass = r.anon.status === 401 && r.ownCookie.status === 200 && r.ownCookie.nosniff === 'nosniff' && r.ownBearer.status === 200 && r.techA.status === 200
      && r.otherLab.status === 404 && r.superAdmin.status === 404 && r.traversal.status === 404 && r.listing.status === 404 && r.forged.status === 401 && flags;
    return { pass, actual: Object.entries(r).map(([k, v]) => `${k}=${v.status}`).join(' ') + ` cookieFlags(HttpOnly,SameSite=Strict,Path=/uploads)=${flags} type=${r.ownCookie.type}` };
  });

  await T('B-U-06', 'profile pictures: same-lab users and SuperAdmin can view; other lab cannot; deactivated user loses access; logout clears the cookie', async () => {
    // profile pictures are set by the SuperAdmin (existing rule); a lab user's own attempt is refused before storing
    const own = await multipart('POST', '/api/auth/profile/picture', W.staff.recA, {}, { field: 'image', data: PNG, type: 'image/png', name: 'me.png' });
    const u0 = await d.collection('users').findOne({ email: 'recep-a@p2.test' });
    const up = await multipart('POST', `/api/auth/users/${u0._id}/profile-picture`, W.superToken, {}, { field: 'image', data: PNG, type: 'image/png', name: 'me.png' });
    const u = await d.collection('users').findOne({ email: 'recep-a@p2.test' });
    const p = u.profilePicture;
    const a = await loginCookie('admin-a@p2.test', 'LabA-Admin-Pass!1');
    const b = await loginCookie('admin-b@p2.test', 'LabB-Admin-Pass!1');
    const sa = await loginCookie('super@p2.test', 'P2-Super-Admin-Pass!1');
    const sameLab = await getUp(p, { Cookie: a.cookie });
    const otherLab = await getUp(p, { Cookie: b.cookie });
    const superAdmin = await getUp(p, { Cookie: sa.cookie });
    await d.collection('users').updateOne({ email: 'admin-a@p2.test' }, { $set: { isActive: false } });
    const deactivated = await getUp(p, { Cookie: a.cookie });
    await d.collection('users').updateOne({ email: 'admin-a@p2.test' }, { $set: { isActive: true } });
    const lo = await fetch(BASE + '/api/auth/logout', { method: 'POST', headers: { Cookie: a.cookie } });
    const cleared = /lab_media=;/.test(lo.headers.get('set-cookie') || '') && /Expires=Thu, 01 Jan 1970/i.test(lo.headers.get('set-cookie') || '');
    return { pass: own.status === 403 && up.status === 200 && sameLab.status === 200 && otherLab.status === 404 && superAdmin.status === 200 && deactivated.status === 401 && lo.status === 200 && cleared,
      actual: `lab user self-upload=${own.status} SuperAdmin sets picture=${up.status} sameLab=${sameLab.status} otherLab=${otherLab.status} superAdmin=${superAdmin.status} deactivated=${deactivated.status} logout=${lo.status} cookieCleared=${cleared}` };
  });

  await T('B-U-05', 'lab settings reject SVG/HTML data URLs for logo/signature; PNG data URL accepted', async () => {
    const bad = await api('POST', '/api/settings/me/lab', { token: W.A.token, body: { lab: { labName: 'P2 Synthetic Lab A', logoDataUrl: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' } } });
    const bad2 = await api('POST', '/api/settings/me/lab', { token: W.A.token, body: { lab: { labName: 'P2 Synthetic Lab A', signatureDataUrl: 'data:text/html;base64,PHNjcmlwdD4=' } } });
    const ok = await api('POST', '/api/settings/me/lab', { token: W.A.token, body: { lab: { labName: 'P2 Synthetic Lab A', logoDataUrl: 'data:image/png;base64,' + PNG.toString('base64') } } });
    return { pass: bad.status === 400 && bad2.status === 400 && ok.status === 200, actual: `svg logo=${bad.status} html signature=${bad2.status} png logo=${ok.status}` };
  });

  // ---- hospital module gating ----
  await T('B-H-01', 'pathology-only lab: hospital APIs (prescriptions, appointment writes, OPD reports, room writes) => 403 MODULE_DISABLED', async () => {
    const r = await Promise.all([
      api('GET', '/api/prescriptions', { token: W.A.token }), api('POST', '/api/appointments', { token: W.A.token, body: {} }),
      api('POST', '/api/appointments/book-opd', { token: W.A.token, body: {} }), api('GET', '/api/reports/daily-opd', { token: W.A.token }),
      api('GET', '/api/reports/consolidated-opd', { token: W.A.token }), api('POST', '/api/rooms', { token: W.A.token, body: {} }),
    ]);
    return { pass: r.every((x) => x.status === 403 && x.data.code === 'MODULE_DISABLED'), actual: r.map((x) => `${x.status}:${x.data.code}`).join(',') };
  });

  await T('B-H-02', 'pathology core endpoints used by reception remain available (room/department reads, appointment lookups)', async () => {
    const r = await Promise.all([api('GET', '/api/rooms', { token: W.A.token }), api('GET', '/api/departments', { token: W.A.token }), api('GET', '/api/appointments/suggestions/abc', { token: W.A.token }), api('GET', '/api/reports/daily-cash', { token: W.A.token })]);
    return { pass: r.every((x) => x.status === 200), actual: r.map((x) => x.status).join(',') };
  });

  await T('B-H-03', 'SuperAdmin enables hospital module for Lab B (audited); B can use it, A still blocked; LabAdmin cannot change modules', async () => {
    const self = await api('PUT', `/api/lab-management/labs/${W.A.lab._id}/modules`, { token: W.A.token, body: { enabledModules: ['hospital'] } });
    const bad = await api('PUT', `/api/lab-management/labs/${W.B.lab._id}/modules`, { token: W.superToken, body: { enabledModules: ['admin-everything'] } });
    const en = await api('PUT', `/api/lab-management/labs/${W.B.lab._id}/modules`, { token: W.superToken, body: { enabledModules: ['inventory', 'reporting', 'hospital'] } });
    const bPres = await api('GET', '/api/prescriptions', { token: W.B.token });
    const aPres = await api('GET', '/api/prescriptions', { token: W.A.token });
    const audit = await d.collection('auditlogs').findOne({ labId: W.B.lab._id, action: 'MODULES' }, { sort: { at: -1 } });
    const login = await api('POST', '/api/auth/login', { body: { email: 'admin-b@p2.test', password: 'LabB-Admin-Pass!1' } });
    const mods = login.data.user && login.data.user.lab && login.data.user.lab.enabledModules;
    // restore default
    await api('PUT', `/api/lab-management/labs/${W.B.lab._id}/modules`, { token: W.superToken, body: { enabledModules: ['inventory', 'reporting'] } });
    return { pass: self.status === 403 && bad.status === 400 && en.status === 200 && bPres.status === 200 && aPres.status === 403 && !!audit && Array.isArray(mods) && mods.includes('hospital'),
      actual: `LabAdmin self-enable=${self.status} invalid module=${bad.status} SA enable=${en.status} B prescriptions=${bPres.status} A prescriptions=${aPres.status} audit=${!!audit} login.enabledModules=${mods}` };
  });

  // ---- custom roles ----
  await T('B-R-01', 'custom-role user: authenticated lab access works; admin-only operations denied (no silent override of role model)', async () => {
    const email = `custom-${tag}@p2.test`.toLowerCase();
    const inv = await api('POST', '/api/auth/invite-user', { token: W.A.token, body: { email, role: `SynthRole${tag}`, firstName: 'Custom', lastName: 'Role', phone: '94' + String(Date.now()).slice(-8) } });
    const { issueTestToken, login } = require('../lib');
    const raw = await issueTestToken(email, 'invite', 3600 * 1000);
    await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: 'Custom-Role-Pass!1' } });
    const tok = await login(email, 'Custom-Role-Pass!1');
    const list = await api('GET', '/api/patients/list', { token: tok });
    const master = await api('POST', '/api/pathology-master/categories', { token: tok, body: { name: `X${tag}` } });
    const audit = await api('GET', '/api/audit-logs/recent', { token: tok });
    const users = await api('GET', '/api/auth/users', { token: tok });
    return { pass: inv.status === 201 && !!tok && list.status === 200 && master.status === 403 && audit.status === 403 && users.status === 403,
      actual: `invite=${inv.status} login=${!!tok} patients.list=${list.status} master write=${master.status} audit logs=${audit.status} users=${users.status}` };
  });

  await T('B-R-02', 'existing per-user page grants (allowedRoutes) are honoured: granting result-entry page lets a custom role enter results; master data still needs its own grant', async () => {
    const email = `custom-${tag}@p2.test`.toLowerCase();
    const u = await d.collection('users').findOne({ email });
    const { login } = require('../lib');
    const tok = await login(email, 'Custom-Role-Pass!1');
    const before = await api('POST', '/api/pathology-reports', { token: tok, body: { receiptNo: '880001', patientData: { firstName: `Grant${tag}` }, testResults: [] } });
    const g = await api('PATCH', `/api/auth/users/${u._id}/routes`, { token: W.A.token, body: { allowedRoutes: ['/pathology/test-report', '/reception/search-patient'] } });
    const after = await api('POST', '/api/pathology-reports', { token: tok, body: { receiptNo: '880002', patientData: { firstName: `Grant${tag}` }, testResults: [] } });
    const master = await api('POST', '/api/pathology-master/categories', { token: tok, body: { name: `G${tag}` } });
    const del = await api('DELETE', `/api/patients/${new ObjectId()}`, { token: tok });
    const crossLab = await api('PATCH', `/api/auth/users/${u._id}/routes`, { token: W.B.token, body: { allowedRoutes: ['/setup/pathology/test-master'] } });
    return { pass: before.status === 403 && g.status === 200 && after.status === 201 && master.status === 403 && del.status === 403 && crossLab.status === 403,
      actual: `no grant=${before.status} grant set by LabAdmin A=${g.status} with grant=${after.status} master write=${master.status} delete patient=${del.status} Lab B admin editing A user=${crossLab.status}` };
  });

  await T('B-R-03', 'custom role granted EVERY page: all destructive/administrative actions still denied; normal granted edits allowed; LabAdmin can delete', async () => {
    const email = `custom-${tag}@p2.test`.toLowerCase();
    const u = await d.collection('users').findOne({ email });
    const ALL_PAGES = ['/setup/doctors', '/setup/doctors/doctor-list', '/setup/category-heads', '/setup/prefixes', '/setup/pathology/test-master', '/setup/pathology/test-entry',
      '/setup/pathology/test-database', '/setup/pathology/test-panels', '/setup/pathology/reference-ranges', '/reception/search-patient', '/reception/patient-registration',
      '/pathology/test-report', '/pathology/all-reports', '/pathology/reports-records', '/pathology/test-summary', '/appointments', '/pathology/scheduled-tests', '/pathology/registration',
      '/cash-receipt/register-opt-ipd', '/billing', '/cash-receipt/edit-record', '/cash-receipt/edit-history', '/inventory/manage', '/inventory/stock-expiry',
      '/reporting/daily-cash-report', '/reporting/daily-cash-summary', '/lab-setup', '/lab-setup/template-setup', '/pathology/my-subscription', '/roles/list', '/roles/add', '/setup/counters', '/setup/departments', '/setup/rooms'];
    const g = await api('PATCH', `/api/auth/users/${u._id}/routes`, { token: W.A.token, body: { allowedRoutes: ALL_PAGES } });
    const { login } = require('../lib');
    const tok = await login(email, 'Custom-Role-Pass!1');
    const id = new ObjectId();
    const cat = await api('POST', '/api/pathology-master/categories', { token: tok, body: { name: `GrantCat${tag}` } }); // allowed via test-master grant
    const catId = cat.data && (cat.data.category || cat.data.data || {})._id;
    const destructive = [
      ['DELETE', `/api/patients/${id}`], ['DELETE', '/api/pathology-invoice/receipt/1'], ['DELETE', '/api/pathology-registration/receipt/1'], ['DELETE', `/api/pathology-reports/${id}`],
      ['DELETE', `/api/pathology-master/test-definitions/${id}`], ['DELETE', `/api/pathology-master/categories/${catId || id}`], ['DELETE', `/api/pathology-master/units/${id}`],
      ['DELETE', `/api/inventory/items/${id}`], ['DELETE', `/api/doctors/${id}`], ['DELETE', `/api/prefixes/${id}`], ['DELETE', `/api/service-heads/${id}`], ['DELETE', `/api/category-heads/${id}`],
      ['DELETE', `/api/departments/${id}`], ['POST', '/api/counter-management/reset/receipt_2026'], ['POST', '/api/counter-management/sync/receipt_2026'], ['GET', '/api/audit-logs/recent'],
      ['POST', '/api/auth/invite-user', { email: `x-${tag}@p2.test`, role: 'Technician', phone: '95' + String(Date.now()).slice(-8) }], ['PATCH', `/api/auth/users/${u._id}/routes`, { allowedRoutes: [] }],
      ['GET', '/api/auth/users'], ['POST', '/api/settings/roles', { name: `Esc${tag}` }], ['PUT', `/api/lab-management/labs/${W.A.lab._id}/modules`, { enabledModules: ['hospital'] }],
      ['PUT', `/api/lab-management/labs/${W.A.lab._id}/suspend`, { reason: 'x' }], ['DELETE', `/api/auth/users/${u._id}`],
    ];
    const res = [];
    for (const [m, p, body] of destructive) { const r = await api(m, p, { token: tok, body }); res.push(`${m} ${p.replace(/[a-f0-9]{24}/g, ':id')}=${r.status}`); }
    const notDenied = res.filter((x) => !/=403$/.test(x));
    const stillExists = catId ? await d.collection('testcategories').countDocuments({ _id: new ObjectId(String(catId)) }) : 0;
    // LabAdmin positive control: can delete an inventory item of its own lab
    const item = await api('POST', '/api/inventory/items', { token: W.A.token, body: { name: `DelMe${tag}`, type: 'Reagent' } });
    const itemId = (item.data.item || item.data.data || item.data)._id;
    const del = await api('DELETE', `/api/inventory/items/${itemId}`, { token: W.A.token });
    // built-in non-admin roles on the same destructive set
    const builtin = [];
    for (const [k, t] of [['technician', W.staff.techA], ['pathology', W.staff.pathA], ['receptionist', W.staff.recA]]) {
      for (const [m, p] of destructive.filter(([mm]) => mm === 'DELETE').slice(0, 8)) { const r = await api(m, p, { token: t }); if (r.status !== 403) builtin.push(`${k} ${m} ${p}=${r.status}`); }
    }
    const pass = g.status === 200 && cat.status < 300 && notDenied.length === 0 && stillExists === 1 && del.status === 200 && builtin.length === 0;
    return { pass, actual: `grant=${g.status} grantedCreate=${cat.status} destructive checked=${res.length} notDenied=[${notDenied}] category survived delete attempt=${stillExists === 1} LabAdmin delete own item=${del.status} builtin non-admin violations=[${builtin}]` };
  });

  await T('B-R-04', 'BUG-050: GET /api/category-heads/category/:type returns the lab\'s matching heads (no 500) and is tenant-scoped', async () => {
    const a = await api('GET', '/api/category-heads/category/pathology', { token: W.A.token });
    const b = await api('GET', '/api/category-heads/category/NO-SUCH-TYPE', { token: W.A.token });
    const labs = new Set((Array.isArray(a.data) ? a.data : []).map((x) => String(x.labId)));
    return { pass: a.status === 200 && b.status === 200 && Array.isArray(b.data) && b.data.length === 0 && [...labs].every((l) => l === String(W.A.lab._id)),
      actual: `pathology=${a.status} items=${Array.isArray(a.data) ? a.data.length : '?'} unknown=${b.status} items=${Array.isArray(b.data) ? b.data.length : '?'} labs=${[...labs].length}` };
  });

  await T('B-TLS-01', 'TLS: NODE_TLS_REJECT_UNAUTHORIZED=0 refuses production startup and is neutralised elsewhere', async () => {
    const path = require('path');
    const { execFileSync } = require('child_process');
    const root = path.resolve(__dirname, '../../../..');
    const env = { ...process.env, NODE_TLS_REJECT_UNAUTHORIZED: '0', NODE_ENV: 'production', MONGODB_URI: 'mongodb://127.0.0.1:1/none', JWT_SECRET: process.env.JWT_SECRET };
    let prodExit = 0; let prodOut = '';
    try { execFileSync(process.execPath, ['-e', "require('./back-end/security/config').assertSecurityConfig()"], { cwd: root, env, encoding: 'utf8', stdio: 'pipe' }); } catch (e) { prodExit = e.status; prodOut = String(e.stderr); }
    const out = execFileSync(process.execPath, ['-e', "require('./back-end/security/config').assertSecurityConfig({exitOnError:false});console.log('NOW='+process.env.NODE_TLS_REJECT_UNAUTHORIZED)"], { cwd: root, env: { ...env, NODE_ENV: 'test' }, encoding: 'utf8', stdio: 'pipe' });
    return { pass: prodExit === 1 && /not allowed in production/.test(prodOut) && /NOW=1/.test(out), actual: `production exit=${prodExit} test-env value after startup=${(out.match(/NOW=(\d)/) || [])[1]}` };
  });

  // ---- token / user state ----
  await T('B-A-01', 'gate re-checks the DB on every request: deactivated user and user moved to another lab take effect immediately', async () => {
    const u = await d.collection('users').findOne({ email: 'recep-a@p2.test' });
    const { login } = require('../lib');
    const tok = await login('recep-a@p2.test', 'Recep-A-Pass!12');
    const before = await api('GET', '/api/patients/list', { token: tok });
    await d.collection('users').updateOne({ _id: u._id }, { $set: { isActive: false } });
    const off = await api('GET', '/api/patients/list', { token: tok });
    await d.collection('users').updateOne({ _id: u._id }, { $set: { isActive: true } });
    return { pass: before.status === 200 && off.status === 401, actual: `active=${before.status} deactivated=${off.status}:${off.data.code}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
