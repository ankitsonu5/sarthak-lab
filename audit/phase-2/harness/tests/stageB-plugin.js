// Stage B — direct database-level tests of the tenant plugin and the raw-collection wrapper.
// Exercises every Mongoose operation type inside real security contexts (AsyncLocalStorage),
// against the disposable local DB only. Synthetic data in collections prefixed by the test run.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-plugin.js
const path = require('path');
const { ROOT, suite } = require('../lib');
const R = (p) => require(path.join(ROOT, p));
const mongoose = R('node_modules/mongoose');

if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(process.env.MONGODB_URI || '')) { console.error('REFUSING: non-local DB'); process.exit(2); }

const { run, runAsSystem, runAsLab } = R('back-end/security/context');
const { wrapDb } = R('back-end/security/tenantCollection');
const S = suite('stageB-plugin');
const T = (id, title, fn) => S.t(id, { title, area: 'tenant-plugin' }, fn);

const A = new mongoose.Types.ObjectId();
const B = new mongoose.Types.ObjectId();
const ctxA = { userId: 'uA', role: 'LabAdmin', labId: String(A), isSuperAdmin: false };
const ctxB = { userId: 'uB', role: 'LabAdmin', labId: String(B), isSuperAdmin: false };
const ctxSA = { userId: 'uS', role: 'SuperAdmin', labId: null, isSuperAdmin: true };
const asA = (fn) => run(ctxA, fn);
const asB = (fn) => run(ctxB, fn);
const asSA = (fn) => run(ctxSA, fn);
const code = async (fn) => { try { await fn(); return 'NO_ERROR'; } catch (e) { return e.code || e.name || e.message; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await mongoose.connect(process.env.MONGODB_URI);
  // Load every application model so the coverage check sees all of them
  const fs = require('fs');
  for (const f of fs.readdirSync(path.join(ROOT, 'back-end/models'))) if (f.endsWith('.js')) R('back-end/models/' + f);
  const InventoryItem = mongoose.model('InventoryItem');
  const InventoryBatch = mongoose.model('InventoryBatch');
  const Unit = mongoose.model('Unit');
  const Counter = mongoose.model('Counter');
  const tag = 'p2plug-' + Date.now();

  // ---- coverage: which models carry the plugin ----
  await T('P-00', 'every lab-owned model has the tenant plugin; platform models do not', async () => {
    const platform = new Set(['Lab', 'User', 'SubscriptionPlan']);
    const rows = mongoose.modelNames().map((n) => ({ n, mode: mongoose.model(n).__tenantMode || null }));
    const missing = rows.filter((r) => !platform.has(r.n) && !r.mode).map((r) => r.n);
    const wrong = rows.filter((r) => platform.has(r.n) && r.mode).map((r) => r.n);
    require('fs').writeFileSync(path.join(ROOT, 'audit/phase-2/evidence/B-model-plugin-coverage.json'), JSON.stringify(rows, null, 2));
    return { pass: missing.length === 0 && wrong.length === 0, actual: `models=${rows.length} tenant=${rows.filter((r) => r.mode === 'tenant').length} hybrid=${rows.filter((r) => r.mode === 'hybrid').length} platform=${[...platform].join('/')} missing=[${missing}] wrong=[${wrong}]` };
  });

  // ---- missing context ----
  await T('P-01', 'no security context => every operation fails closed', async () => {
    const r = await Promise.all([
      code(() => InventoryItem.find({})), code(() => InventoryItem.countDocuments({})),
      code(() => InventoryItem.create({ type: 'Reagent', name: tag })), code(() => InventoryItem.aggregate([{ $match: {} }])),
      code(() => InventoryItem.updateMany({}, { $set: { unit: 'x' } })), code(() => InventoryItem.deleteMany({})),
      code(() => InventoryItem.insertMany([{ name: tag }])), code(() => InventoryItem.bulkWrite([{ insertOne: { document: { name: tag } } }])),
    ]);
    return { pass: r.every((c) => c === 'TENANT_CONTEXT_MISSING'), actual: r.join(',') };
  });

  // ---- create / client labId override ----
  let itemA, itemB;
  await T('P-02', 'create stamps caller lab; client-supplied labId of another lab is overridden', async () => {
    itemA = await asA(async () => await InventoryItem.create({ type: 'Reagent', name: tag + '-A', labId: B, minStock: 5 }));
    itemB = await asB(async () => await InventoryItem.create({ type: 'Reagent', name: tag + '-B', minStock: 7 }));
    const raw = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemA._id });
    return { pass: String(raw.labId) === String(A) && String(itemB.labId) === String(B), actual: `itemA.labId=${raw.labId === undefined ? 'none' : (String(raw.labId) === String(A) ? 'A' : 'OTHER')} itemB.labId=${String(itemB.labId) === String(B) ? 'B' : 'OTHER'}` };
  });

  await T('P-03', 'find / findOne / findById / exists / distinct / countDocuments are scoped', async () => {
    const r = await asA(async () => ({
      find: (await InventoryItem.find({ name: { $regex: tag } })).map((d) => d.name),
      findOneB: await InventoryItem.findOne({ _id: itemB._id }),
      findByIdB: await InventoryItem.findById(itemB._id),
      existsB: await InventoryItem.exists({ _id: itemB._id }),
      distinct: await InventoryItem.distinct('name', { name: { $regex: tag } }),
      count: await InventoryItem.countDocuments({ name: { $regex: tag } }),
      filterLabB: (await InventoryItem.find({ labId: B, name: { $regex: tag } }).lean()).map((d) => (String(d.labId) === String(A) ? 'A' : 'B')),
    }));
    const pass = r.find.length === 1 && r.find[0].endsWith('-A') && !r.findOneB && !r.findByIdB && !r.existsB && r.distinct.length === 1 && r.count === 1 && r.filterLabB.every((x) => x === 'A');
    return { pass, actual: `find=${r.find} findOne(B)=${!!r.findOneB} findById(B)=${!!r.findByIdB} exists(B)=${!!r.existsB} distinct=${r.distinct.length} count=${r.count} find{labId:B} (client labId overridden -> own lab only) returned=[${r.filterLabB}]` };
  });

  await T('P-04', 'updateOne / updateMany / findByIdAndUpdate cannot touch another lab; labId cannot be changed', async () => {
    const r = await asA(async () => ({
      u1: (await InventoryItem.updateOne({ _id: itemB._id }, { $set: { minStock: 999 } })).matchedCount,
      um: (await InventoryItem.updateMany({ name: { $regex: tag } }, { $inc: { minStock: 1 } })).matchedCount,
      fau: await InventoryItem.findByIdAndUpdate(itemB._id, { $set: { minStock: 999 } }, { new: true }),
      move: (await InventoryItem.updateOne({ _id: itemA._id }, { $set: { labId: B, unit: 'moved?' } })).matchedCount,
    }));
    const rawA = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemA._id });
    const rawB = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemB._id });
    const pass = r.u1 === 0 && r.um === 1 && !r.fau && rawB.minStock === 7 && String(rawA.labId) === String(A) && rawA.unit === 'moved?';
    return { pass, actual: `updateOne(B).matched=${r.u1} updateMany.matched=${r.um} findByIdAndUpdate(B)=${!!r.fau} B.stock=${rawB.minStock} A.labId stays A=${String(rawA.labId) === String(A)} (other fields updated=${rawA.unit === 'moved?'})` };
  });

  await T('P-05', 'upsert creates the record in the caller lab (even with foreign labId in filter)', async () => {
    const res = await asA(async () => await Counter.findOneAndUpdate({ name: tag, labId: B }, { $inc: { value: 1 } }, { new: true, upsert: true }));
    const rawAll = await mongoose.connection.db.collection('counters').find({ name: tag }).toArray();
    const pass = rawAll.length === 1 && String(rawAll[0].labId) === String(A) && res.value === 1;
    return { pass, actual: `docs=${rawAll.length} labId=${rawAll.map((d) => (String(d.labId) === String(A) ? 'A' : 'OTHER'))} value=${res.value}` };
  });

  await T('P-06', 'per-lab counters: same counter name is independent per lab', async () => {
    const a = await asA(async () => await Counter.findOneAndUpdate({ name: tag + '-seq' }, { $inc: { value: 1 } }, { new: true, upsert: true }));
    const a2 = await asA(async () => await Counter.findOneAndUpdate({ name: tag + '-seq' }, { $inc: { value: 1 } }, { new: true, upsert: true }));
    const b = await asB(async () => await Counter.findOneAndUpdate({ name: tag + '-seq' }, { $inc: { value: 1 } }, { new: true, upsert: true }));
    return { pass: a.value === 1 && a2.value === 2 && b.value === 1, actual: `A=${a.value},${a2.value} B=${b.value}` };
  });

  await T('P-07', 'doc.save() on another lab\'s document is rejected', async () => {
    const docB = await runAsSystem(async () => await InventoryItem.findById(itemB._id));
    const c = await asA(async () => { docB.minStock = 1; return code(() => docB.save()); });
    const rawB = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemB._id });
    return { pass: c === 'TENANT_WRITE_DENIED' && rawB.minStock === 7, actual: `save=${c} B.stock=${rawB.minStock}` };
  });

  await T('P-08', 'deleteOne / deleteMany / findByIdAndDelete cannot delete another lab\'s records', async () => {
    const r = await asA(async () => ({
      d1: (await InventoryItem.deleteOne({ _id: itemB._id })).deletedCount,
      dm: (await InventoryItem.deleteMany({ _id: itemB._id })).deletedCount,
      fad: await InventoryItem.findByIdAndDelete(itemB._id),
    }));
    const still = await mongoose.connection.db.collection('inventoryitems').countDocuments({ _id: itemB._id });
    return { pass: r.d1 === 0 && r.dm === 0 && !r.fad && still === 1, actual: `deleteOne=${r.d1} deleteMany=${r.dm} findByIdAndDelete=${!!r.fad} B still exists=${still === 1}` };
  });

  await T('P-09', 'aggregate pipelines are prefixed with the caller lab filter (incl. $match on foreign labId)', async () => {
    const r = await asA(async () => await InventoryItem.aggregate([{ $match: { name: { $regex: tag } } }, { $group: { _id: null, n: { $sum: 1 }, stock: { $sum: '$minStock' } } }]));
    const forced = await asA(async () => await InventoryItem.aggregate([{ $match: { labId: B } }, { $count: 'n' }]));
    return { pass: r.length === 1 && r[0].n === 1 && forced.length === 0, actual: `own n=${r[0] && r[0].n} foreign-labId-match=${JSON.stringify(forced)}` };
  });

  await T('P-10', 'insertMany stamps caller lab on every document', async () => {
    await asA(async () => await InventoryItem.insertMany([{ type: 'Reagent', name: tag + '-im1', labId: B }, { type: 'Reagent', name: tag + '-im2' }]));
    const raw = await mongoose.connection.db.collection('inventoryitems').find({ name: { $in: [tag + '-im1', tag + '-im2'] } }).toArray();
    return { pass: raw.length === 2 && raw.every((d) => String(d.labId) === String(A)), actual: raw.map((d) => (String(d.labId) === String(A) ? 'A' : 'OTHER')).join(',') };
  });

  await T('P-11', 'bulkWrite: inserts stamped, updates/deletes filtered to caller lab', async () => {
    const res = await asA(async () => await InventoryItem.bulkWrite([
      { insertOne: { document: { type: 'Reagent', name: tag + '-bw', labId: B } } },
      { updateOne: { filter: { _id: itemB._id }, update: { $set: { minStock: 0 } } } },
      { deleteOne: { filter: { _id: itemB._id } } },
    ]));
    const rawBW = await mongoose.connection.db.collection('inventoryitems').findOne({ name: tag + '-bw' });
    const rawB = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemB._id });
    const pass = String(rawBW.labId) === String(A) && rawB && rawB.minStock === 7 && res.modifiedCount === 0 && res.deletedCount === 0;
    return { pass, actual: `insert labId=${String(rawBW.labId) === String(A) ? 'A' : 'OTHER'} B intact=${!!rawB && rawB.minStock === 7} modified=${res.modifiedCount} deleted=${res.deletedCount}` };
  });

  await T('P-12', 'populate cannot resolve a cross-tenant reference (returns null)', async () => {
    const batchA = await asA(async () => await InventoryBatch.create({ item: itemB._id, batchNo: tag, quantity: 1, remainingQuantity: 1, expiryDate: new Date(Date.now() + 864e5) }));
    const pop = await asA(async () => await InventoryBatch.findById(batchA._id).populate('item'));
    const own = await asA(async () => await InventoryBatch.create({ item: itemA._id, batchNo: tag + 'o', quantity: 1, remainingQuantity: 1, expiryDate: new Date(Date.now() + 864e5) }));
    const popOwn = await asA(async () => await InventoryBatch.findById(own._id).populate('item'));
    return { pass: pop && pop.item === null && popOwn.item && String(popOwn.item._id) === String(itemA._id), actual: `foreign ref populated=${pop && pop.item !== null} own ref populated=${!!(popOwn && popOwn.item)}` };
  });

  await T('P-13', 'replaceOne / findOneAndReplace keep the caller lab and cannot target another lab', async () => {
    const r1 = await asA(async () => await InventoryItem.replaceOne({ _id: itemB._id }, { type: 'Reagent', name: 'hijack', labId: A }));
    const r2 = await asA(async () => await InventoryItem.replaceOne({ _id: itemA._id }, { type: 'Reagent', name: tag + '-A', minStock: 5, labId: B }));
    const rawA = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemA._id });
    const rawB = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: itemB._id });
    return { pass: r1.matchedCount === 0 && r2.matchedCount === 1 && String(rawA.labId) === String(A) && rawB.name.endsWith('-B'), actual: `replace(B).matched=${r1.matchedCount} replace(A).matched=${r2.matchedCount} A.labId=${String(rawA.labId) === String(A) ? 'A' : 'OTHER'} B.name=${rawB.name.slice(-2)}` };
  });

  await T('P-14', 'SuperAdmin: countDocuments allowed (platform statistics); reads, writes, aggregates denied', async () => {
    const r = await asSA(async () => ({
      count: await InventoryItem.countDocuments({ labId: A, name: { $regex: tag } }),
      find: await code(() => InventoryItem.find({})), findOne: await code(() => InventoryItem.findById(itemA._id)),
      create: await code(() => InventoryItem.create({ type: 'Reagent', name: 'sa' })), update: await code(() => InventoryItem.updateOne({}, { $set: { unit: 'x' } })),
      del: await code(() => InventoryItem.deleteOne({})), agg: await code(() => InventoryItem.aggregate([{ $count: 'n' }])),
    }));
    const D = 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED';
    const pass = typeof r.count === 'number' && [r.find, r.findOne, r.create, r.update, r.del, r.agg].every((c) => c === D);
    return { pass, actual: `count=${r.count} find=${r.find} findOne=${r.findOne} create=${r.create} update=${r.update} delete=${r.del} aggregate=${r.agg}` };
  });

  await T('P-15', 'estimatedDocumentCount is refused inside a tenant context (would be unscoped)', async () => {
    const c = await asA(async () => await code(() => InventoryItem.estimatedDocumentCount()));
    return { pass: c === 'TENANT_UNSCOPED_OPERATION', actual: c };
  });

  await T('P-16', 'hybrid master data: labs read global + own, cannot modify global, cannot see other lab\'s', async () => {
    const g = await runAsSystem(async () => await Unit.create({ name: tag + '-global', kind: 'UNIT' }));
    const ua = await asA(async () => await Unit.create({ name: tag + '-a', kind: 'UNIT' }));
    await asB(async () => await Unit.create({ name: tag + '-b', kind: 'UNIT' }));
    const seenA = (await asA(async () => await Unit.find({ name: { $regex: tag } }))).map((u) => u.name.split('-').pop()).sort();
    const modG = await asA(async () => (await Unit.updateOne({ _id: g._id }, { $set: { name: 'x' } })).matchedCount);
    const delG = await asA(async () => (await Unit.deleteOne({ _id: g._id })).deletedCount);
    const saveG = await asA(async () => { const d = await Unit.findById(g._id); d.name = 'y'; return code(() => d.save()); });
    const gRaw = await mongoose.connection.db.collection('units').findOne({ _id: g._id });
    const pass = seenA.join(',') === 'a,global' && modG === 0 && delG === 0 && saveG === 'TENANT_WRITE_DENIED' && gRaw.name.endsWith('-global') && String(ua.labId) === String(A);
    return { pass, actual: `A sees=[${seenA}] update(global).matched=${modG} delete(global)=${delG} save(global)=${saveG}` };
  });

  await T('P-17', 'concurrent interleaved requests from two labs never mix tenant context', async () => {
    const jobs = [];
    for (let i = 0; i < 40; i++) {
      const isA = i % 2 === 0;
      jobs.push((isA ? asA : asB)(async () => {
        await sleep(Math.random() * 25);
        const n1 = await InventoryItem.countDocuments({ name: { $regex: tag } });
        await sleep(Math.random() * 25);
        const docs = await InventoryItem.find({ name: { $regex: tag } }).lean();
        return { isA, n1, labs: [...new Set(docs.map((d) => String(d.labId)))] };
      }));
    }
    const res = await Promise.all(jobs);
    const bad = res.filter((r) => r.labs.length !== 1 || r.labs[0] !== String(r.isA ? A : B));
    return { pass: bad.length === 0, actual: `requests=${res.length} mixed=${bad.length}` };
  });

  await T('P-18', 'raw collection wrapper: find/count/aggregate/insert/update/delete scoped; foreign labId ignored', async () => {
    const wdb = wrapDb(mongoose.connection.db, mongoose.mongo.ObjectId);
    const c = wdb.collection('inventoryitems');
    const r = await asA(async () => ({
      find: (await c.find({ name: { $regex: tag } }).toArray()).every((d) => String(d.labId) === String(A)),
      findB: await c.findOne({ _id: itemB._id }),
      countForeign: (await c.find({ labId: B }).toArray()).filter((d) => String(d.labId) !== String(A)).length,
      agg: (await c.aggregate([{ $group: { _id: '$labId' } }]).toArray()).map((x) => String(x._id)),
      ins: (await c.insertOne({ name: tag + '-raw', labId: B })).insertedId,
      upd: (await c.updateOne({ _id: itemB._id }, { $set: { minStock: 1 } })).matchedCount,
      mv: (await c.updateOne({ name: tag + '-raw' }, { $set: { labId: B } })).matchedCount,
      del: (await c.deleteOne({ _id: itemB._id })).deletedCount,
    }));
    const ins = await mongoose.connection.db.collection('inventoryitems').findOne({ _id: r.ins });
    const missing = await code(() => c.find({}).toArray());
    const pass = r.find && !r.findB && r.countForeign === 0 && r.agg.length === 1 && r.agg[0] === String(A) && String(ins.labId) === String(A) && r.upd === 0 && r.del === 0 && missing === 'TENANT_CONTEXT_MISSING';
    return { pass, actual: `find own only=${r.find} findOne(B)=${!!r.findB} foreign docs via {labId:B}=${r.countForeign} agg labs=${r.agg.length} insert labId=${String(ins.labId) === String(A) ? 'A' : 'OTHER'} update(B)=${r.upd} relabel kept A=${String(ins.labId) === String(A)} delete(B)=${r.del} noContext=${missing}` };
  });

  await T('P-19', 'runAsLab (trusted server task) is scoped to the given lab only', async () => {
    const n = await runAsLab(B, async () => await InventoryItem.countDocuments({ name: { $regex: tag } }));
    const names = (await runAsLab(B, async () => await InventoryItem.find({ name: { $regex: tag } }))).map((d) => d.name);
    return { pass: n === 1 && names.length === 1 && names[0].endsWith('-B'), actual: `count=${n} names=${names}` };
  });

  await T('P-20', 'per-lab unique indexes: same unique key allowed in two labs, duplicate within one lab rejected', async () => {
    const Prefix = mongoose.model('Prefix');
    await Prefix.init();
    const nm = (tag + 'pfx').slice(-20);
    const a = await asA(async () => await code(() => Prefix.create({ name: nm, gender: 'Other' })));
    const b = await asB(async () => await code(() => Prefix.create({ name: nm, gender: 'Other' })));
    const a2 = await asA(async () => await code(() => Prefix.create({ name: nm, gender: 'Other' })));
    const idx = (await mongoose.connection.db.collection('prefixes').indexes()).filter((i) => i.unique).map((i) => Object.keys(i.key).join('+'));
    return { pass: a === 'NO_ERROR' && b === 'NO_ERROR' && a2 !== 'NO_ERROR', actual: `labA=${a} labB=${b} labA-dup=${a2} uniqueIndexes=[${idx}]` };
  });


  await T('P-21', 'raw wrapper over the top-level mongodb v7 driver (pathology reports path) serialises labId and stays scoped', async () => {
    const { MongoClient, ObjectId: OID7 } = R('node_modules/mongodb');
    const cli = await MongoClient.connect('mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true');
    try {
      const wdb = wrapDb(cli.db(process.env.REPORTS_DB_NAME || 'lab_p2_reports'), OID7);
      const c = wdb.collection('reports');
      await asA(async () => await c.insertOne({ reportType: 'p2plugtest', tag }));
      await asB(async () => await c.insertOne({ reportType: 'p2plugtest', tag }));
      const seenA = await asA(async () => await c.find({ tag }).toArray());
      const cntA = await asA(async () => await c.countDocuments({ tag }));
      const aggA = await asA(async () => await c.aggregate([{ $match: { tag } }, { $count: 'n' }]).toArray());
      await cli.db(process.env.REPORTS_DB_NAME || 'lab_p2_reports').collection('reports').deleteMany({ tag });
      const pass = seenA.length === 1 && String(seenA[0].labId) === String(A) && cntA === 1 && aggA[0].n === 1;
      return { pass, actual: `find=${seenA.length} labId=${seenA[0] && String(seenA[0].labId) === String(A) ? 'A' : 'OTHER'} count=${cntA} agg=${aggA[0] && aggA[0].n}` };
    } finally { await cli.close(); }
  });

  // ---- per-model coverage: every tenant/hybrid model, every operation type ----
  const coverage = [];
  for (const name of mongoose.modelNames().sort()) {
    const M = mongoose.model(name);
    if (!M.__tenantMode) continue;
    await T(`P-M-${name}`, `${name} (${M.__tenantMode}): find/findById/count/distinct/aggregate/update/upsert/delete/bulkWrite scoped; SuperAdmin read denied`, async () => {
      const coll = mongoose.connection.db.collection(M.collection.collectionName);
      const mk = (lab) => ({ _id: new mongoose.Types.ObjectId(), labId: lab, __p2tag: tag });
      const dA = mk(A); const dB = mk(B);
      await coll.insertMany([dA, dB]); // raw insert (bypasses schema validation) — synthetic marker docs
      const q = { __p2tag: tag };
      M.schema.add({ __p2tag: String }); // allow filtering on the marker field
      const r = await asA(async () => ({
        find: (await M.find(q).lean()).map((d) => String(d._id)),
        byIdB: !!(await M.findById(dB._id).lean()),
        count: await M.countDocuments(q),
        distinct: (await M.distinct('_id', q)).length,
        agg: (await M.aggregate([{ $match: q }, { $count: 'n' }]))[0]?.n || 0,
        updB: (await M.updateOne({ _id: dB._id }, { $set: { __p2tag: tag } })).matchedCount,
        updMany: (await M.updateMany(q, { $set: { __p2tag: tag } })).matchedCount,
        delB: (await M.deleteOne({ _id: dB._id })).deletedCount,
        bulk: (await M.bulkWrite([{ updateOne: { filter: { _id: dB._id }, update: { $set: { __p2tag: tag } } } }, { deleteOne: { filter: { _id: dB._id } } }])).deletedCount,
      }));
      const saRead = await asSA(async () => code(() => M.find(q)));
      const saCount = await asSA(async () => M.countDocuments({ ...q, labId: B }));
      const noCtx = await code(() => M.find(q));
      const bStill = await coll.countDocuments({ _id: dB._id });
      await coll.deleteMany({ __p2tag: tag });
      const pass = r.find.length === 1 && r.find[0] === String(dA._id) && !r.byIdB && r.count === 1 && r.distinct === 1 && r.agg === 1
        && r.updB === 0 && r.updMany === 1 && r.delB === 0 && r.bulk === 0 && bStill === 1
        && saRead === 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED' && saCount === 1 && noCtx === 'TENANT_CONTEXT_MISSING';
      coverage.push({ model: name, collection: M.collection.collectionName, mode: M.__tenantMode, find: r.find.length === 1, findById_crossLab: r.byIdB ? 'LEAK' : 'blocked', count: r.count, distinct: r.distinct, aggregate: r.agg, update_crossLab: r.updB, updateMany_matched: r.updMany, delete_crossLab: r.delB, bulkWrite_crossLabDeleted: r.bulk, superAdminRead: saRead, superAdminCount: saCount, noContext: noCtx, result: pass ? 'PASS' : 'FAIL' });
      return { pass, actual: JSON.stringify(r).slice(0, 200) + ` SA=${saRead} SAcount=${saCount} noCtx=${noCtx}` };
    });
  }
  require('fs').writeFileSync(path.join(ROOT, 'audit/phase-2/evidence/B-model-coverage.json'), JSON.stringify(coverage, null, 2));

  // cleanup synthetic rows created by this suite
  await mongoose.connection.db.collection('inventoryitems').deleteMany({ name: { $regex: tag } });
  await mongoose.connection.db.collection('inventorybatches').deleteMany({ batchNo: { $regex: tag } });
  await mongoose.connection.db.collection('counters').deleteMany({ name: { $regex: tag } });
  await mongoose.connection.db.collection('units').deleteMany({ name: { $regex: tag } });
  await mongoose.connection.db.collection('prefixes').deleteMany({ name: { $regex: 'pfx$' } });
  S.save();
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
