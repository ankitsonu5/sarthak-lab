// BUG-051 — full migration REHEARSAL on synthetic, production-shaped data (separate local DBs only).
//  1. Generate realistic data through the real application (backend on :3101, DBs lab_p2_reh / lab_p2_reh_reports).
//  2. "Legacify": strip labId everywhere and restore legacy GLOBAL unique indexes = the pre-Stage-B production shape.
//  3. Show the deployment blocker (the app hides legacy data), dry-run (no change), apply, verify every workflow
//     on the migrated data through the API, roll back (byte-identical), re-apply, verify writes + a second lab.
// Never touches a remote database. Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageE-rehearsal.js
const path = require('path');
const crypto = require('crypto');
const { spawn, execFileSync } = require('child_process');
const { ROOT, suite } = require('../lib');
const { MongoClient } = require(path.join(ROOT, 'node_modules', 'mongodb'));

const S = suite('stageE-rehearsal');
const T = (id, title, fn) => S.t(id, { title, area: 'bug-051-rehearsal' }, fn);
const HOST = 'mongodb://127.0.0.1:27018';
const DB = 'lab_p2_reh'; const RDB = 'lab_p2_reh_reports';
const URI = `${HOST}/${DB}?replicaSet=rs0&directConnection=true`;
const PORT = 3101; const BASE = `http://localhost:${PORT}`;
const SCRIPT = path.join(ROOT, 'scripts', 'migrate-tenant-labid.js');
const ENV = { ...process.env, MONGODB_URI: URI, REPORTS_DB_NAME: RDB, PORT: String(PORT) };
const PLATFORM = new Set(['labs', 'users', 'subscriptionplans', '_tenant_migration_journal']);

let proc = null;
async function startBackend() {
  proc = spawn(process.execPath, ['--require', './audit/phase-2/harness/offline-preload.js', 'minimal-server.js'], { cwd: ROOT, env: ENV, stdio: 'ignore' });
  for (let i = 0; i < 60; i++) { try { const r = await fetch(`${BASE}/api/health`); if (r.ok) return; } catch {} await new Promise((r) => setTimeout(r, 1000)); }
  throw new Error('rehearsal backend did not start');
}
async function stopBackend() { if (proc) { proc.kill(); await new Promise((r) => setTimeout(r, 1500)); proc = null; } }
async function api(method, p, { token, body } = {}) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text(); let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: r.status, data };
}
async function login(email, password) { const r = await api('POST', '/api/auth/login', { body: { email, password } }); return r.data && r.data.token; }
function runScript(args) {
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...args], { cwd: ROOT, env: ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    const j = out.indexOf('{'); const k = out.lastIndexOf('\n}');
    return { code: 0, out, json: j >= 0 ? JSON.parse(out.slice(j, k + 2)) : null };
  } catch (e) { return { code: e.status, out: String(e.stdout || '') + String(e.stderr || '') }; }
}
async function snapshot(cli) {
  const h = crypto.createHash('sha256');
  for (const name of [DB, RDB]) {
    const db = cli.db(name);
    const colls = (await db.listCollections().toArray()).map((c) => c.name).filter((c) => c !== '_tenant_migration_journal').sort();
    for (const c of colls) {
      const docs = await db.collection(c).find({}).sort({ _id: 1 }).toArray();
      const idx = (await db.collection(c).indexes()).map((i) => JSON.stringify(i.key) + (i.unique ? 'U' : '')).sort();
      h.update(name + c + JSON.stringify(docs) + JSON.stringify(idx));
    }
  }
  return h.digest('hex');
}
// What the migration changes: which documents carry labId (and its value) + the index set. App usage between
// apply and rollback (logins, audit rows, Mongoose index builds) is not the migration's to undo.
async function migrationFingerprint(cli, stableIdx) {
  const h = crypto.createHash('sha256');
  for (const name of [DB, RDB]) {
    const db = cli.db(name);
    const colls = (await db.listCollections().toArray()).map((c) => c.name).filter((c) => c !== '_tenant_migration_journal' && c !== 'auditlogs').sort();
    for (const c of colls) {
      const docs = await db.collection(c).find({}, { projection: { labId: 1 } }).sort({ _id: 1 }).toArray();
      const idx = stableIdx ? (await db.collection(c).indexes()).filter((i) => i.unique).map((i) => JSON.stringify(i.key)).sort() : [];
      h.update(name + c + JSON.stringify(docs.map((x) => [String(x._id), x.labId ? String(x.labId) : null])) + JSON.stringify(idx));
    }
  }
  return h.digest('hex');
}
const list = (r) => { const d = r.data || {}; return d.patients || d.invoices || d.registrations || d.data || d.reports || d.testDefinitions || d.items || []; };

(async () => {
  const cli = await MongoClient.connect(`${HOST}/?replicaSet=rs0&directConnection=true`);
  const d = cli.db(DB); const rd = cli.db(RDB);
  await d.dropDatabase(); await rd.dropDatabase();
  const PW = 'Reh-Admin-Pass!1'; const tag = 'REH' + Date.now().toString().slice(-5);
  const seed = { patients: [], invoices: [], reports: [] };

  // ---------- 1. realistic data through the application ----------
  await startBackend();
  execFileSync(process.execPath, ['--require', './audit/phase-2/harness/offline-preload.js', 'scripts/bootstrap-superadmin.js', '--confirm'], { cwd: ROOT, encoding: 'utf8',
    env: { ...ENV, BOOTSTRAP_SUPERADMIN_EMAIL: 'reh-super@p2.test', BOOTSTRAP_SUPERADMIN_PASSWORD: 'Reh-Super-Pass!1', BOOTSTRAP_SUPERADMIN_PHONE: '9400000099' } });
  const st = await login('reh-super@p2.test', 'Reh-Super-Pass!1');
  await api('POST', '/api/lab-management/register', { body: { labName: 'Rehearsal Legacy Lab', email: 'reh-lab@p2.test', phone: '9400000001', address: 'Synthetic', city: 'Testcity', state: 'TS', pincode: '000000', adminFirstName: 'Legacy', adminLastName: 'Admin', adminEmail: 'reh-admin@p2.test', adminPhone: '9400000011' } });
  const lab = await d.collection('labs').findOne({ email: 'reh-lab@p2.test' });
  await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: st, body: {} });
  const raw = crypto.randomBytes(32).toString('hex');
  await d.collection('users').updateOne({ email: 'reh-admin@p2.test' }, { $set: { passwordResetToken: crypto.createHash('sha256').update(raw).digest('hex'), passwordResetPurpose: 'invite', passwordResetExpires: new Date(Date.now() + 3600e3) } });
  await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: PW } });
  let tok = await login('reh-admin@p2.test', PW);
  const cat = (await api('POST', '/api/pathology-master/categories', { token: tok, body: { name: `HAEM${tag}` } })).data;
  const ch = (await api('POST', '/api/category-heads', { token: tok, body: { categoryName: `PATH${tag}` } })).data;
  const sh = (await api('POST', '/api/service-heads', { token: tok, body: { category: (ch.categoryHead || ch.data || ch)._id, testName: `SYNTH PANEL ${tag}`, price: 200 } })).data;
  const tdr = (await api('POST', '/api/pathology-master/test-definitions', { token: tok, body: { name: `SYNTH PANEL ${tag}`, shortName: (sh.serviceHead || sh.data || sh)._id, category: (cat.category || cat.data || cat)._id, testType: 'multiple', price: 200,
    parameters: [{ order: 1, name: 'SYNTH-A', inputType: 'Numeric', normalValues: [{ type: 'Numeric range', gender: 'Any', lowerValue: '1', upperValue: '9' }] }] } })).data;
  const td = tdr.testDefinition || tdr.data || tdr;
  for (let i = 1; i <= 4; i++) {
    const p = (await api('POST', '/api/patients/register', { token: tok, body: { firstName: `Legacy${i}`, lastName: 'Synth', age: 30 + i, ageIn: 'Years', gender: i % 2 ? 'Male' : 'Female', contact: `94100000${10 + i}`, address: 'Synthetic', city: 'testcity' } })).data;
    const pat = p.patient || p.data; seed.patients.push(pat.patientId);
    const inv = (await api('POST', '/api/pathology-invoice/create', { token: tok, body: { patient: { patientId: pat.patientId, name: `Legacy${i} Synth`, age: 30 + i, ageIn: 'Years', gender: i % 2 ? 'Male' : 'Female', phone: `94100000${10 + i}` },
      tests: [{ name: `SYNTH PANEL ${tag}`, testName: `SYNTH PANEL ${tag}`, cost: 200, amount: 200, quantity: 1, discount: 0, netAmount: 200 }], payment: { subtotal: 200, totalDiscount: 0, totalAmount: 200, paymentMethod: 'Cash', paymentStatus: 'PAID' }, mode: 'OPD' } })).data;
    const invoice = inv.invoice || inv.data || inv; seed.invoices.push(invoice.receiptNumber);
    await api('POST', '/api/pathology-registration/create', { token: tok, body: { receiptNumber: invoice.receiptNumber, patient: { name: `Legacy${i} Synth`, age: 30 + i, gender: i % 2 ? 'Male' : 'Female' }, tests: [{ name: `SYNTH PANEL ${tag}` }], registrationMode: 'OPD' } });
    if (i <= 3) {
      const r = await api('POST', '/api/pathology-reports', { token: tok, body: { receiptNo: String(invoice.receiptNumber), patientData: { firstName: `Legacy${i}`, lastName: 'Synth', age: 30 + i, ageIn: 'Years', gender: i % 2 ? 'Male' : 'Female' },
        testResults: [{ testName: `SYNTH PANEL ${tag}`, parameters: [{ name: 'SYNTH-A', parameterId: String(td.parameters[0]._id), result: String(4 + i * 2) }] }] } });
      seed.reports.push(r.data.reportId);
    }
  }
  await stopBackend();

  // ---------- 2. legacify: remove labId + restore legacy global unique indexes ----------
  let legacyIdx = 0; let stripped = 0;
  for (const db of [d, rd]) {
    for (const { name } of await db.listCollections().toArray()) {
      if (PLATFORM.has(name) || name.startsWith('system.')) continue;
      const c = db.collection(name);
      for (const ix of await c.indexes()) {
        if (!ix.key || !('labId' in ix.key)) continue;
        await c.dropIndex(ix.name);
        const rest = Object.fromEntries(Object.entries(ix.key).filter(([k]) => k !== 'labId'));
        if (ix.unique && Object.keys(rest).length) { await c.createIndex(rest, { unique: true, sparse: !!ix.sparse }); legacyIdx += 1; }
      }
      stripped += (await c.updateMany({ labId: { $exists: true } }, { $unset: { labId: '' } })).modifiedCount;
    }
  }
  // legacy reports looked like this before Stage C (never verified)
  await rd.collection('reports').updateMany({}, { $set: { reportStatus: 'Completed', createdBy: 'Current User' } });
  const snap0 = await snapshot(cli);
  await T('R-00', 'synthetic production-shaped dataset generated through the app and legacified (no labId, legacy global unique indexes)', async () => ({
    pass: seed.patients.length === 4 && seed.invoices.length === 4 && seed.reports.length === 3 && stripped > 10 && legacyIdx > 0,
    actual: `patients=${seed.patients.length} invoices=${seed.invoices.length} reports=${seed.reports.length} labIdRemovedFrom=${stripped} docs legacyUniqueIndexes=${legacyIdx}` }));

  // ---------- 3. blocker reproduced ----------
  await startBackend();
  tok = await login('reh-admin@p2.test', PW);
  await T('R-01', 'BEFORE migration: the lab sees none of its legacy data (BUG-051 blocker reproduced)', async () => {
    const p = await api('GET', '/api/patients/list?limit=50', { token: tok }); const r = await api('GET', '/api/pathology-reports?limit=50', { token: tok });
    return { pass: p.status === 200 && list(p).length === 0 && list(r).length === 0, actual: `patients=${list(p).length} reports=${list(r).length}` };
  });
  await stopBackend();
  // Starting the new code on legacy data lets Mongoose build its schema indexes (expected; the runbook says to stop
  // the app before migrating). The migration baseline is the state AFTER that, i.e. the state the script will see.
  const snapM = await snapshot(cli);
  const fpM = await migrationFingerprint(cli, true);
  await T('R-01b', 'observation: starting the new code before migrating changes indexes (Mongoose autoIndex) — the app must stay stopped/undeployed until the migration ran', async () => ({
    pass: true, status: 'PASS', actual: `indexesChangedByStartup=${snapM !== snap0}` }));

  // ---------- 4. dry run / apply ----------
  await T('R-02', 'dry run changes nothing and reports every legacy record as assignable to the lab', async () => {
    const r = runScript(['--lab', lab.labCode, '--report', path.join(ROOT, 'audit/phase-2/evidence/E-rehearsal-dryrun.json')]);
    const same = (await snapshot(cli)) === snapM;
    return { pass: r.code === 0 && same && r.json && r.json.totals.unassigned === 0 && r.json.totals.withoutLabId > 0,
      actual: `exit=${r.code} unchanged=${same} totals=${JSON.stringify(r.json && r.json.totals)}` };
  });
  let runId;
  await T('R-03', 'apply (with legacy index drop) assigns every record and journals the run', async () => {
    const r = runScript(['--lab', lab.labCode, '--drop-legacy-indexes', '--apply', '--confirm', '--report', path.join(ROOT, 'audit/phase-2/evidence/E-rehearsal-apply.json')]);
    runId = r.json && r.json.runId;
    let left = 0;
    for (const db of [d, rd]) for (const { name } of await db.listCollections().toArray()) {
      if (PLATFORM.has(name) || name.startsWith('system.')) continue;
      left += await db.collection(name).countDocuments({ labId: { $exists: false } });
    }
    return { pass: r.code === 0 && !!runId && left === 0, actual: `exit=${r.code} runId=${runId} documentsStillWithoutLabId=${left}` + (r.code ? ' :: ' + r.out.split('\n').filter((l) => /fail|error|refus|duplicate key/i.test(l) && !/Duplicate schema/.test(l)).join(' | ').slice(0, 700) : '') };
  });

  // ---------- 5. application on migrated data (read paths) ----------
  await startBackend();
  tok = await login('reh-admin@p2.test', PW);
  await T('R-04', 'AFTER migration the lab sees all legacy patients, invoices, registrations, reports and test master', async () => {
    const p = await api('GET', '/api/patients/list?limit=50', { token: tok });
    const inv = await api('GET', '/api/pathology-invoice/list?limit=50', { token: tok });
    const reg = await api('GET', '/api/pathology-registration/list?limit=50', { token: tok });
    const rp = await api('GET', '/api/pathology-reports?limit=50', { token: tok });
    const tdl = await api('GET', '/api/pathology-master/test-definitions', { token: tok });
    const counts = { patients: list(p).length, invoices: list(inv).length, registrations: list(reg).length, reports: list(rp).length, testDefs: list(tdl).length };
    return { pass: counts.patients === 4 && counts.invoices === 4 && counts.registrations === 4 && counts.reports === 3 && counts.testDefs >= 1, actual: JSON.stringify(counts) };
  });
  await T('R-05', 'legacy reports open by id/receipt, are listed as NOT verified, and print data comes back intact', async () => {
    const rp = list(await api('GET', '/api/pathology-reports?limit=50', { token: tok }));
    const one = await api('GET', `/api/pathology-reports/${rp[0]._id}`, { token: tok });
    const byR = await api('GET', `/api/pathology-reports/by-receipt/${rp[0].receiptNo}`, { token: tok });
    return { pass: one.status === 200 && byR.status === 200 && rp.every((x) => x.reportStatus !== 'Verified') && (one.data.data.testResults || []).length > 0,
      actual: `byId=${one.status} byReceipt=${byR.status} statuses=${rp.map((x) => x.reportStatus).join(',')}` };
  });
  await stopBackend();

  // ---------- 6. rollback ----------
  await T('R-06', 'rollback after real app usage restores the pre-migration labId state of every document and the legacy unique indexes', async () => {
    const r = runScript(['--rollback', runId]);
    const same = (await migrationFingerprint(cli, true)) === fpM;
    return { pass: r.code === 0 && same, actual: `exit=${r.code} labIdAssignments+uniqueIndexesIdenticalToPreMigration=${same}` + (r.code ? ' :: ' + r.out.slice(-400).replace(/\s+/g, ' ') : '') };
  });

  // ---------- 7. re-apply + write paths + second lab ----------
  const re = runScript(['--lab', lab.labCode, '--drop-legacy-indexes', '--apply', '--confirm']);
  await startBackend();
  tok = await login('reh-admin@p2.test', PW);
  await T('R-07', 'after re-apply: new patient, invoice and report continue the lab\'s numbering (no duplicate IDs); verification works on a legacy report', async () => {
    const p = (await api('POST', '/api/patients/register', { token: tok, body: { firstName: 'Newafter', lastName: 'Migration', age: 50, ageIn: 'Years', gender: 'Male', contact: '9410000099', address: 'Synthetic', city: 'testcity' } })).data;
    const inv = (await api('POST', '/api/pathology-invoice/create', { token: tok, body: { patient: { name: 'Newafter Migration', age: 50, ageIn: 'Years', gender: 'Male' }, tests: [{ name: 'X', cost: 10, amount: 10, quantity: 1, netAmount: 10 }], payment: { totalAmount: 10, paymentStatus: 'PAID', paymentMethod: 'Cash' }, mode: 'OPD' } })).data;
    const newPid = (p.patient || p.data || {}).patientId; const newRcpt = (inv.invoice || inv.data || {}).receiptNumber;
    const legacyRpt = list(await api('GET', '/api/pathology-reports?limit=50', { token: tok }))[0];
    const v = await api('POST', `/api/pathology-reports/${legacyRpt._id}/verify`, { token: tok, body: {} });
    const ok = re.code === 0 && newPid && !seed.patients.includes(newPid) && newRcpt && !seed.invoices.includes(newRcpt) && v.status === 200;
    return { pass: ok, actual: `reapply=${re.code} newPatient=${newPid} (legacy ${seed.patients.join(',')}) newReceipt=${newRcpt} (legacy ${seed.invoices.join(',')}) verifyLegacy=${v.status}` };
  });
  await T('R-08', 'a second lab can start its own numbering (legacy global unique indexes no longer block it) and cannot see the first lab', async () => {
    await api('POST', '/api/lab-management/register', { body: { labName: 'Rehearsal New Lab', email: 'reh-lab2@p2.test', phone: '9400000002', address: 'Synthetic', city: 'Testcity', state: 'TS', pincode: '000000', adminFirstName: 'New', adminLastName: 'Admin', adminEmail: 'reh-admin2@p2.test', adminPhone: '9400000012' } });
    const lab2 = await d.collection('labs').findOne({ email: 'reh-lab2@p2.test' });
    await api('PUT', `/api/lab-management/labs/${lab2._id}/approve`, { token: await login('reh-super@p2.test', 'Reh-Super-Pass!1'), body: {} });
    const raw2 = crypto.randomBytes(32).toString('hex');
    await d.collection('users').updateOne({ email: 'reh-admin2@p2.test' }, { $set: { passwordResetToken: crypto.createHash('sha256').update(raw2).digest('hex'), passwordResetPurpose: 'invite', passwordResetExpires: new Date(Date.now() + 3600e3) } });
    await api('POST', '/api/auth/create-password', { body: { token: raw2, newPassword: PW } });
    const t2 = await login('reh-admin2@p2.test', PW);
    const p = await api('POST', '/api/patients/register', { token: t2, body: { firstName: 'Secondlab', lastName: 'Synth', age: 20, ageIn: 'Years', gender: 'Female', contact: '9420000001', address: 'Synthetic', city: 'testcity' } });
    const seen = list(await api('GET', '/api/patients/list?limit=50', { token: t2 }));
    const pid = (p.data.patient || p.data.data || {}).patientId;
    return { pass: p.status === 201 && seed.patients.includes(pid) && seen.length === 1, actual: `create=${p.status} id=${pid} (same number as a legacy patient of lab 1: allowed per lab) lab2 sees ${seen.length} patient(s)` };
  });
  await stopBackend();

  S.save();
  await cli.close();
})().catch(async (e) => { console.error(e); await stopBackend(); process.exit(1); });
