#!/usr/bin/env node
/**
 * Phase 2 (BUG-051): tenant backfill + index migration for data created before Stage B.
 *
 * Records created before Stage B have no `labId`; the tenant plugin hides them from every lab (fail closed).
 * This script assigns each such record to its laboratory and migrates legacy global unique indexes to the
 * per-lab compound indexes declared by the models.
 *
 * SAFE BY DEFAULT
 *   - Default mode is a DRY RUN: nothing is written; a full plan + conflict report is printed.
 *   - --apply requires --confirm. Every change is journaled (collection `_tenant_migration_journal`) under a runId.
 *   - --rollback <runId> undoes exactly that run (labId unset on journaled documents, dropped indexes recreated,
 *     indexes created by the run dropped).
 *   - Non-local databases are refused unless BOTH --allow-remote and --i-have-a-verified-backup are given.
 *     (Running against production requires owner approval and a verified backup; see audit/phase-2.)
 *
 * OWNERSHIP RULES (in order)
 *   1. document already has labId            -> untouched
 *   2. a reference field (createdBy, userId, registeredBy, updatedBy, enteredBy) points to a user with a labId
 *                                            -> that lab
 *   3. --lab <labCode> given                 -> that default lab
 *   4. otherwise                             -> left untouched and listed as UNASSIGNED
 *   Hybrid vocabulary models (Unit, TestCategory): --hybrid lab (default) assigns them like other data;
 *   --hybrid global keeps them as platform-wide read-only vocabulary (labId null).
 *
 * USAGE
 *   node backend/scripts/migrate-tenant-labid.js [--lab LAB00001] [--hybrid lab|global] [--drop-legacy-indexes]
 *        [--apply --confirm] [--rollback <runId>] [--report <file.json>]
 *   Env: MONGODB_URI (main DB), REPORTS_DB_NAME (default 'hospital_management').
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const { MongoClient } = require('mongodb');

const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };

const URI = process.env.MONGODB_URI;
const REPORTS_DB = process.env.REPORTS_DB_NAME || 'hospital_management';
const JOURNAL = '_tenant_migration_journal';
const REF_FIELDS = ['createdBy', 'userId', 'registeredBy', 'updatedBy', 'enteredBy'];
const BATCH = 500;

function isLocal(uri) { return /^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri || ''); }
function log(...a) { console.log(...a); }

function loadModels() {
  const dir = path.join(__dirname, '..', 'models');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.js')) require(path.join(dir, f));
  return mongoose.modelNames().map((n) => mongoose.model(n)).filter((M) => M.__tenantMode)
    .map((M) => ({ model: M.modelName, collection: M.collection.collectionName, mode: M.__tenantMode, indexes: M.schema.indexes() }));
}

const sameKeys = (a, b) => { const ka = Object.keys(a); const kb = Object.keys(b); return ka.length === kb.length && ka.every((k, i) => k === kb[i] && a[k] === b[k]); };

async function plan(mainDb, reportsDb, targets, defaultLab, hybridMode) {
  const users = await mainDb.collection('users').find({ labId: { $ne: null } }, { projection: { _id: 1, labId: 1 } }).toArray();
  const userLab = new Map(users.map((u) => [String(u._id), u.labId]));
  const out = [];
  for (const t of targets) {
    const coll = t.db.collection(t.collection);
    const missing = { $or: [{ labId: { $exists: false } }, { labId: null }] };
    const total = await coll.countDocuments({});
    const orphans = await coll.countDocuments(missing);
    const row = { db: t.db.databaseName, collection: t.collection, model: t.model, mode: t.mode, total, withoutLabId: orphans, inferred: 0, toDefaultLab: 0, keptGlobal: 0, unassigned: 0, assignments: [], legacyUniqueIndexes: [], perLabIndexes: [], conflicts: [] };
    if (orphans) {
      const cursor = coll.find(missing, { projection: Object.fromEntries(REF_FIELDS.map((f) => [f, 1])) });
      for await (const d of cursor) {
        let lab = null;
        for (const f of REF_FIELDS) { const v = d[f]; if (v && userLab.has(String(v))) { lab = userLab.get(String(v)); break; } }
        if (lab) { row.inferred++; row.assignments.push([d._id, lab]); continue; }
        if (t.mode === 'hybrid' && hybridMode === 'global') { row.keptGlobal++; continue; }
        if (defaultLab) { row.toDefaultLab++; row.assignments.push([d._id, defaultLab._id]); continue; }
        row.unassigned++;
      }
    }
    // index plan (only for model collections in the main DB)
    if (t.indexes) {
      let existing = [];
      try { existing = await coll.indexes(); } catch { existing = []; }
      for (const [keys, options] of t.indexes) {
        if (!keys.labId || !(options && options.unique)) continue;
        const exists = existing.some((ix) => sameKeys(ix.key, keys));
        const legacyKeys = Object.fromEntries(Object.entries(keys).filter(([k]) => k !== 'labId'));
        const legacy = existing.filter((ix) => ix.unique && !ix.key.labId && sameKeys(ix.key, legacyKeys));
        legacy.forEach((ix) => row.legacyUniqueIndexes.push({ name: ix.name, key: ix.key, options: Object.fromEntries(Object.entries(ix).filter(([k]) => !['v', 'key', 'ns'].includes(k))) }));
        row.perLabIndexes.push({ key: keys, options, exists });
        // Duplicate check for the per-lab unique index AFTER the planned backfill
        const fields = Object.keys(legacyKeys);
        const assigned = new Map(row.assignments.map(([id, lab]) => [String(id), lab]));
        const groups = new Map();
        const proj = Object.fromEntries([...fields, 'labId'].map((f) => [f, 1]));
        const filter = options.partialFilterExpression || {};
        for await (const d of coll.find(filter, { projection: proj })) {
          const lab = d.labId || assigned.get(String(d._id)) || null;
          if (lab === null) continue;
          const vals = fields.map((f) => d[f]);
          if (!options.partialFilterExpression && vals.every((v) => v === undefined)) { /* missing key values are still indexed as null */ }
          const k = String(lab) + '|' + JSON.stringify(vals);
          groups.set(k, (groups.get(k) || 0) + 1);
        }
        for (const [k, n] of groups) if (n > 1) row.conflicts.push({ index: keys, labAndValues: k, count: n });
      }
    }
    out.push(row);
  }
  return out;
}

async function apply(rows, dbs, runId, dropLegacy) {
  const journalDb = dbs.main;
  const J = journalDb.collection(JOURNAL);
  const summary = { documentsUpdated: 0, indexesCreated: 0, legacyIndexesDropped: 0, skippedIndexModels: [] };
  // Rehearsal fix: the run record exists from the start, so a run that fails half-way can still be rolled back.
  await J.insertOne({ runId, type: 'run', status: 'in-progress', startedAt: new Date(), at: new Date() });
  const dropped = new Set(); // several models can map to one collection: drop each legacy index only once
  for (const row of rows) {
    const db = row.db === dbs.main.databaseName ? dbs.main : dbs.reports;
    const coll = db.collection(row.collection);
    for (let i = 0; i < row.assignments.length; i += BATCH) {
      const chunk = row.assignments.slice(i, i + BATCH);
      const res = await coll.bulkWrite(chunk.map(([_id, labId]) => ({ updateOne: { filter: { _id, $or: [{ labId: { $exists: false } }, { labId: null }] }, update: { $set: { labId } } } })), { ordered: false });
      await J.insertMany(chunk.map(([_id, labId]) => ({ runId, type: 'set-labId', db: row.db, collection: row.collection, docId: _id, labId, at: new Date() })));
      summary.documentsUpdated += res.modifiedCount;
    }
    if (!row.perLabIndexes.length) continue;
    if (row.conflicts.length) { summary.skippedIndexModels.push({ collection: row.collection, reason: `${row.conflicts.length} duplicate key group(s) within a lab` }); continue; }
    const collExisted = (await db.listCollections({ name: row.collection }, { nameOnly: true }).toArray()).length > 0;
    const createdNames = new Set();
    for (const ix of row.perLabIndexes) {
      if (ix.exists) continue;
      const name = await coll.createIndex(ix.key, ix.options);
      if (createdNames.has(name)) continue; // same index declared twice in the schema
      createdNames.add(name);
      await J.insertOne({ runId, type: 'index-create', db: row.db, collection: row.collection, name, at: new Date() });
      summary.indexesCreated++;
    }
    if (!collExisted && createdNames.size) {
      // createIndex creates the collection; remember it so rollback can remove it again if still empty
      await J.insertOne({ runId, type: 'collection-create', db: row.db, collection: row.collection, at: new Date() });
    }
    if (dropLegacy) {
      for (const lx of row.legacyUniqueIndexes) {
        const k = `${row.db}.${row.collection}.${lx.name}`;
        if (dropped.has(k)) continue;
        dropped.add(k);
        await J.insertOne({ runId, type: 'index-drop', db: row.db, collection: row.collection, name: lx.name, key: lx.key, options: lx.options, at: new Date() });
        try { await coll.dropIndex(lx.name); summary.legacyIndexesDropped++; } catch (err) { if (!/index not found/i.test(err.message)) throw err; }
      }
    }
  }
  await J.updateOne({ runId, type: 'run' }, { $set: { status: 'applied', summary, at: new Date() } });
  return summary;
}

async function rollback(dbs, runId) {
  const J = dbs.main.collection(JOURNAL);
  const run = await J.findOne({ runId, type: 'run' });
  if (!run) throw new Error(`No applied run with runId ${runId}`);
  if (run.status === 'rolled-back') throw new Error(`Run ${runId} was already rolled back`);
  const res = { labIdUnset: 0, indexesRecreated: 0, indexesDropped: 0 };
  const pick = (name) => (name === dbs.main.databaseName ? dbs.main : dbs.reports);
  // 1) recreate legacy indexes this run dropped. Done FIRST: if data created after the migration violates a
  //    legacy global unique index, the rollback stops here before any document is changed.
  for await (const e of J.find({ runId, type: 'index-drop' })) {
    const { name, ...rest } = e.options || {};
    try {
      await pick(e.db).collection(e.collection).createIndex(e.key, { ...rest, name: e.name });
    } catch (err) {
      throw new Error(`Rollback stopped before changing documents: cannot recreate legacy index ${e.collection}.${e.name} (${err.message}). Data created after the migration conflicts with the old global uniqueness; resolve manually.`);
    }
    res.indexesRecreated++;
  }
  // 2) remove labId from documents this run assigned (only if still the value the run set)
  for await (const e of J.find({ runId, type: 'set-labId' })) {
    const r = await pick(e.db).collection(e.collection).updateOne({ _id: e.docId, labId: e.labId }, { $unset: { labId: 1 } });
    res.labIdUnset += r.modifiedCount;
  }
  // 3) drop the per-lab indexes this run created
  for await (const e of J.find({ runId, type: 'index-create' })) {
    try { await pick(e.db).collection(e.collection).dropIndex(e.name); res.indexesDropped++; } catch (err) { if (!/index not found/i.test(err.message)) throw err; }
  }
  // 4) remove collections this run created (only if still empty)
  for await (const e of J.find({ runId, type: 'collection-create' })) {
    const c = pick(e.db).collection(e.collection);
    if ((await c.estimatedDocumentCount()) === 0) { await c.drop().catch(() => {}); res.collectionsDropped = (res.collectionsDropped || 0) + 1; }
  }
  await J.updateOne({ runId, type: 'run' }, { $set: { status: 'rolled-back', rolledBackAt: new Date(), rollback: res } });
  return res;
}

async function main() {
  if (!URI) { console.error('MONGODB_URI is required'); process.exit(2); }
  if (!isLocal(URI) && !(flag('--allow-remote') && flag('--i-have-a-verified-backup'))) {
    console.error('REFUSING: non-local database. Production runs need owner approval, a verified backup, and both --allow-remote and --i-have-a-verified-backup.');
    process.exit(3);
  }
  const doApply = flag('--apply');
  const rb = opt('--rollback');
  if (doApply && !flag('--confirm')) { console.error('REFUSING: --apply requires --confirm (run the dry run first and review it).'); process.exit(4); }
  const hybridMode = opt('--hybrid', 'lab');
  if (!['lab', 'global'].includes(hybridMode)) { console.error('--hybrid must be lab or global'); process.exit(2); }

  const client = await MongoClient.connect(URI);
  const mainDb = client.db();
  const dbs = { main: mainDb, reports: client.db(REPORTS_DB) };
  try {
    if (rb) {
      const r = await rollback(dbs, rb);
      log(JSON.stringify({ mode: 'rollback', runId: rb, result: r }, null, 2));
      return;
    }
    const models = loadModels();
    const targets = models.map((m) => ({ ...m, db: mainDb }));
    targets.push({ model: '(raw) reports', collection: 'reports', mode: 'tenant', db: dbs.reports, indexes: null });
    targets.push({ model: '(raw) report counters', collection: 'counters', mode: 'tenant', db: dbs.reports, indexes: null });

    let defaultLab = null;
    const code = opt('--lab');
    if (code) {
      defaultLab = await mainDb.collection('labs').findOne({ labCode: code });
      if (!defaultLab) { console.error(`Lab ${code} not found`); process.exit(5); }
    }
    const rows = await plan(mainDb, dbs.reports, targets, defaultLab, hybridMode);
    const totals = rows.reduce((a, r) => { for (const k of ['withoutLabId', 'inferred', 'toDefaultLab', 'keptGlobal', 'unassigned']) a[k] = (a[k] || 0) + r[k]; a.conflicts += r.conflicts.length; a.legacyUniqueIndexes += r.legacyUniqueIndexes.length; a.perLabIndexesMissing += r.perLabIndexes.filter((x) => !x.exists).length; return a; }, { conflicts: 0, legacyUniqueIndexes: 0, perLabIndexesMissing: 0 });
    const report = {
      mode: doApply ? 'apply' : 'dry-run', mainDb: mainDb.databaseName, reportsDb: REPORTS_DB, defaultLab: defaultLab ? defaultLab.labCode : null, hybridMode,
      dropLegacyIndexes: flag('--drop-legacy-indexes'), totals,
      collections: rows.filter((r) => r.withoutLabId || r.legacyUniqueIndexes.length || r.conflicts.length || r.perLabIndexes.some((x) => !x.exists))
        .map(({ assignments, ...r }) => r),
    };
    if (doApply) {
      const runId = `mig-${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(3).toString('hex')}`;
      report.runId = runId;
      try {
        report.applied = await apply(rows, dbs, runId, flag('--drop-legacy-indexes'));
      } catch (err) {
        await dbs.main.collection(JOURNAL).updateOne({ runId, type: 'run' }, { $set: { status: 'failed', error: err.message, at: new Date() } }).catch(() => {});
        console.error(`Apply FAILED part-way (run ${runId}): ${err.message}`);
        console.error(`Everything this run changed is journaled. Undo it with: node backend/scripts/migrate-tenant-labid.js --rollback ${runId}`);
        throw err;
      }
      report.rollbackCommand = `node backend/scripts/migrate-tenant-labid.js --rollback ${runId}`;
    }
    const json = JSON.stringify(report, null, 2);
    const out = opt('--report');
    if (out) fs.writeFileSync(out, json);
    log(json);
    if (!doApply && totals.unassigned) log(`\nNOTE: ${totals.unassigned} document(s) have no inferable lab. Pass --lab <labCode> to assign them, or review them manually.`);
    if (totals.conflicts) log(`\nNOTE: ${totals.conflicts} duplicate-key conflict group(s): per-lab unique indexes for those collections will NOT be created until resolved.`);
  } finally {
    await client.close();
  }
}

main().catch((e) => { console.error('Migration failed:', e.message); process.exit(1); });
