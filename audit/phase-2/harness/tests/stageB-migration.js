// BUG-051 — tests of back-end/scripts/migrate-tenant-labid.js on SYNTHETIC legacy-shaped data only.
// Uses separate local DBs lab_p2_migr / lab_p2_migr_reports (dropped and re-seeded on every run).
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-migration.js
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { ROOT, EVID, suite } = require('../lib');
const { MongoClient, ObjectId } = require(path.join(ROOT, 'node_modules', 'mongodb'));

const S = suite('stageB-migration');
const T = (id, title, fn) => S.t(id, { title, area: 'bug-051-migration' }, fn);
const HOST = 'mongodb://127.0.0.1:27018';
const DB = 'lab_p2_migr'; const RDB = 'lab_p2_migr_reports';
const URI = `${HOST}/${DB}?replicaSet=rs0&directConnection=true`;
const SCRIPT = path.join(ROOT, 'back-end', 'scripts', 'migrate-tenant-labid.js');

function runScript(extraArgs, { uri = URI } = {}) {
  const env = { ...process.env, MONGODB_URI: uri, REPORTS_DB_NAME: RDB };
  try {
    const out = execFileSync(process.execPath, [SCRIPT, ...extraArgs], { cwd: ROOT, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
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

(async () => {
  const cli = await MongoClient.connect(`${HOST}/?replicaSet=rs0&directConnection=true`);
  const d = cli.db(DB); const rd = cli.db(RDB);
  await d.dropDatabase(); await rd.dropDatabase();
  // ---- synthetic legacy data (pre-Stage-B shape: no labId, global unique indexes) ----
  const L1 = new ObjectId(); const L2 = new ObjectId(); const U2 = new ObjectId();
  await d.collection('labs').insertMany([
    { _id: L1, labCode: 'MIG001', labName: 'Synthetic Migration Lab 1', email: 'mig1@p2.test', phone: '9300000001', approvalStatus: 'approved', subscriptionStatus: 'active', isActive: true },
    { _id: L2, labCode: 'MIG002', labName: 'Synthetic Migration Lab 2', email: 'mig2@p2.test', phone: '9300000002', approvalStatus: 'approved', subscriptionStatus: 'active', isActive: true },
  ]);
  await d.collection('users').insertOne({ _id: U2, email: 'mig-admin2@p2.test', role: 'LabAdmin', labId: L2, phone: '9300000012', username: 'mig2', password: 'x' });
  await d.collection('patients').createIndex({ patientId: 1 }, { unique: true, name: 'patientId_1' }); // legacy global unique
  await d.collection('patients').insertMany([
    { patientId: 'PAT000001', firstName: 'Migone' }, { patientId: 'PAT000002', firstName: 'Migtwo' }, { patientId: 'PAT000003', firstName: 'Migthree' },
    { patientId: 'PAT000009', firstName: 'Miginferred', createdBy: U2 },
  ]);
  await d.collection('categoryheads').insertMany([{ categoryId: 'CAT00001', categoryName: 'PATHOLOGY' }, { categoryId: 'CAT00001', categoryName: 'DUPLICATE ID' }]); // conflict (10 orphan documents in total: 4 patients, 2 category heads, 1 unit, 1 counter, 2 reports)
  await d.collection('units').insertOne({ name: 'mg/dL', kind: 'UNIT' }); // hybrid vocabulary
  await d.collection('counters').insertOne({ name: 'patient_counter', value: 3 });
  await rd.collection('reports').insertMany([{ reportType: 'pathology', receiptNo: '1', patientData: { firstName: 'Migone' } }, { reportType: 'pathology', receiptNo: '2', patientData: { firstName: 'Migtwo' } }]);
  const s0 = await snapshot(cli);

  await T('M-01', 'refuses a non-local database without --allow-remote and --i-have-a-verified-backup', async () => {
    const r = runScript([], { uri: 'mongodb+srv://user:pass@cluster0.example.invalid/LAbBook' });
    return { pass: r.code === 3 && /REFUSING: non-local/.test(r.out), actual: `exit=${r.code} ${r.out.trim().slice(0, 120)}` };
  });

  await T('M-02', 'dry run (default) changes nothing and reports orphans, inference, legacy indexes and conflicts', async () => {
    const r = runScript(['--lab', 'MIG001', '--report', path.join(EVID, 'B-migration-dryrun.json')]);
    const s1 = await snapshot(cli);
    const t = r.json && r.json.totals;
    const pass = r.code === 0 && r.json.mode === 'dry-run' && s1 === s0 && t.withoutLabId === 10 && t.inferred === 1 && t.toDefaultLab === 9 && t.unassigned === 0 && t.conflicts >= 1 && t.legacyUniqueIndexes >= 1;
    return { pass, actual: `exit=${r.code} unchanged=${s1 === s0} totals=${JSON.stringify(t)}` };
  });

  await T('M-03', 'dry run without --lab lists records with no inferable lab as UNASSIGNED (never guesses)', async () => {
    const r = runScript([]);
    return { pass: r.code === 0 && r.json.totals.unassigned === 9 && r.json.totals.inferred === 1 && (await snapshot(cli)) === s0, actual: `unassigned=${r.json.totals.unassigned} inferred=${r.json.totals.inferred}` };
  });

  await T('M-04', '--apply without --confirm is refused; nothing changes', async () => {
    const r = runScript(['--lab', 'MIG001', '--apply']);
    return { pass: r.code === 4 && (await snapshot(cli)) === s0, actual: `exit=${r.code}` };
  });

  let run1;
  await T('M-05', 'apply: every orphan assigned (inferred -> Lab 2, rest -> default Lab 1), journaled, per-lab indexes created, legacy index dropped, conflicting collection skipped', async () => {
    const r = runScript(['--lab', 'MIG001', '--drop-legacy-indexes', '--apply', '--confirm', '--report', path.join(EVID, 'B-migration-apply.json')]);
    run1 = r.json && r.json.runId;
    const pats = await d.collection('patients').find({}).toArray();
    const inferred = pats.find((p) => p.patientId === 'PAT000009');
    const others = pats.filter((p) => p.patientId !== 'PAT000009');
    const rep = await rd.collection('reports').find({}).toArray();
    const idx = (await d.collection('patients').indexes()).map((i) => Object.keys(i.key).join('+') + (i.unique ? '(U)' : ''));
    const chIdx = (await d.collection('categoryheads').indexes()).map((i) => Object.keys(i.key).join('+'));
    const journal = await d.collection('_tenant_migration_journal').countDocuments({ runId: run1 });
    const unit = await d.collection('units').findOne({});
    const pass = r.code === 0 && String(inferred.labId) === String(L2) && others.every((p) => String(p.labId) === String(L1)) && rep.every((x) => String(x.labId) === String(L1))
      && String(unit.labId) === String(L1) && !idx.includes('patientId(U)') && idx.includes('labId+patientId(U)') && !chIdx.includes('labId+categoryId')
      && r.json.applied.skippedIndexModels.some((x) => x.collection === 'categoryheads') && journal > 0;
    return { pass, actual: `exit=${r.code} runId=${run1} applied=${JSON.stringify(r.json && r.json.applied)} patientIndexes=[${idx}] categoryheads skipped=${!chIdx.includes('labId+categoryId')} journal=${journal}` };
  });

  await T('M-06', 'after apply the data is visible to its owning lab through the tenant plugin (and not to the other lab)', async () => {
    const mongoose = require(path.join(ROOT, 'node_modules', 'mongoose'));
    const { runAsLab } = require(path.join(ROOT, 'back-end', 'security', 'context'));
    await mongoose.connect(URI, { autoIndex: false }); // the app's own index builds are not part of the migration journal
    require(path.join(ROOT, 'back-end', 'models', 'Patient'));
    const Patient = mongoose.model('Patient');
    const a = await runAsLab(L1, async () => (await Patient.find({}).lean()).map((p) => p.patientId).sort());
    const b = await runAsLab(L2, async () => (await Patient.find({}).lean()).map((p) => p.patientId).sort());
    await mongoose.disconnect();
    return { pass: a.join() === 'PAT000001,PAT000002,PAT000003' && b.join() === 'PAT000009', actual: `lab1=[${a}] lab2=[${b}]` };
  });

  await T('M-07', 'apply is idempotent: a second run changes nothing', async () => {
    const before = await snapshot(cli);
    const r = runScript(['--lab', 'MIG001', '--drop-legacy-indexes', '--apply', '--confirm']);
    const after = await snapshot(cli);
    return { pass: r.code === 0 && r.json.applied.documentsUpdated === 0 && r.json.applied.indexesCreated === 0 && before === after, actual: `applied=${JSON.stringify(r.json.applied)} unchanged=${before === after}` };
  });

  await T('M-08', 'rollback restores the exact pre-migration state (documents and indexes)', async () => {
    const r = runScript(['--rollback', run1]);
    const s2 = await snapshot(cli);
    const again = runScript(['--rollback', run1]);
    return { pass: r.code === 0 && s2 === s0 && again.code !== 0, actual: `exit=${r.code} result=${JSON.stringify(r.json && r.json.result)} identicalToOriginal=${s2 === s0} second rollback refused=${again.code !== 0}` };
  });

  await T('M-09', 're-apply after rollback; a second lab can then reuse per-lab numbers (legacy global index gone)', async () => {
    const r = runScript(['--lab', 'MIG001', '--drop-legacy-indexes', '--apply', '--confirm']);
    let dupOk = true;
    try { await d.collection('patients').insertOne({ patientId: 'PAT000001', firstName: 'Lab2own', labId: L2 }); } catch { dupOk = false; }
    let sameLabDup = true;
    try { await d.collection('patients').insertOne({ patientId: 'PAT000001', firstName: 'Lab1dup', labId: L1 }); } catch { sameLabDup = false; }
    fs.writeFileSync(path.join(EVID, 'B-migration-run2.txt'), String(r.json && r.json.runId));
    return { pass: r.code === 0 && dupOk && !sameLabDup, actual: `apply=${r.code} lab2 PAT000001 allowed=${dupOk} duplicate within lab1 rejected=${!sameLabDup}` };
  });

  await T('M-10', 'rollback is refused safely (no document changed) when post-migration data conflicts with the legacy global index', async () => {
    const run2 = fs.readFileSync(path.join(EVID, 'B-migration-run2.txt'), 'utf8').trim();
    const before = await snapshot(cli);
    const r = runScript(['--rollback', run2]);
    const after = await snapshot(cli);
    return { pass: r.code !== 0 && /Rollback stopped before changing documents/.test(r.out) && before === after, actual: `exit=${r.code} unchanged=${before === after} ${r.out.trim().split('\n').pop().slice(0, 160)}` };
  });

  await T('M-11', '--hybrid global keeps vocabulary (Units/TestCategories) platform-wide', async () => {
    await d.collection('units').insertOne({ name: 'g/dL', kind: 'UNIT' });
    const r = runScript(['--lab', 'MIG001', '--hybrid', 'global']);
    return { pass: r.code === 0 && r.json.totals.keptGlobal === 1, actual: `keptGlobal=${r.json.totals.keptGlobal}` };
  });

  await d.dropDatabase(); await rd.dropDatabase();
  S.save();
  await cli.close();
})().catch((e) => { console.error(e); process.exit(1); });
