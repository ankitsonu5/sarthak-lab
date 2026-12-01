// Phase 2, Stage B — tenant scoping for raw MongoDB driver access.
//
// A few routes use the native driver (db.collection(...)) instead of Mongoose models, which bypasses
// the tenant plugin. wrapDb(db) returns an object whose collection(name) applies the same rules:
//   - every filter gets {labId: <caller lab>} (or {$or:[own, global]} for hybrid reads)
//   - inserted documents get labId; updates cannot change labId
//   - aggregate pipelines are prefixed with a $match on labId
//   - missing context => error (fail closed); SuperAdmin => countDocuments only
const { resolve } = require('./tenantPlugin');
const { TenantAccessError } = require('./context');

const HYBRID = new Set(['testcategories', 'units']);

function scoped(filter, lab, hybridRead) {
  const f = filter && typeof filter === 'object' ? { ...filter } : {};
  if (hybridRead) return { $and: [f, { $or: [{ labId: lab }, { labId: null }] }] };
  delete f.labId;
  return { $and: [f, { labId: lab }] };
}
function stripLabId(update) {
  if (!update || typeof update !== 'object' || Array.isArray(update)) return update;
  const u = { ...update };
  delete u.labId;
  for (const k of Object.keys(u)) {
    if (k.startsWith('$') && u[k] && typeof u[k] === 'object') { u[k] = { ...u[k] }; delete u[k].labId; }
  }
  return u;
}

// Stage C security fix: sub-pipelines ($lookup / $unionWith / $facet) must also be tenant-scoped, otherwise a
// join by receipt number (numbering restarts at 1 in every lab) returns another lab's documents.
// $lookup with localField/foreignField is rewritten to the equivalent form with a scoped pipeline (MongoDB 5.0+).
// Stages that cannot be scoped ($graphLookup, $merge, $out) are refused (fail closed).
function labMatch(l, coll) { return HYBRID.has(coll) ? { $or: [{ labId: l }, { labId: null }] } : { labId: l }; }
function scopePipeline(pipeline, l) {
  if (!Array.isArray(pipeline)) return pipeline;
  return pipeline.map((stage) => {
    if (!stage || typeof stage !== 'object') return stage;
    const op = Object.keys(stage)[0];
    const v = stage[op];
    if (op === '$lookup') {
      const from = typeof v.from === 'string' ? v.from : (v.from && v.from.coll);
      const pipe = [{ $match: labMatch(l, from) }, ...scopePipeline(v.pipeline || [], l)];
      return { $lookup: { ...v, pipeline: pipe } };
    }
    if (op === '$unionWith') {
      const coll = typeof v === 'string' ? v : v.coll;
      const sub = typeof v === 'string' ? [] : (v.pipeline || []);
      return { $unionWith: { coll, pipeline: [{ $match: labMatch(l, coll) }, ...scopePipeline(sub, l)] } };
    }
    if (op === '$facet') {
      const out = {};
      for (const [k, sub] of Object.entries(v || {})) out[k] = scopePipeline(sub, l);
      return { $facet: out };
    }
    if (op === '$graphLookup' || op === '$merge' || op === '$out') {
      throw new TenantAccessError(`Aggregation stage ${op} is not allowed on tenant data`, 'TENANT_PIPELINE_DENIED', 500);
    }
    return stage;
  });
}

// ObjectIdCtor must be the ObjectId class of the driver that owns `coll` (BSON versions differ between the
// top-level 'mongodb' package and the one bundled with mongoose; mixing them fails serialization).
function wrapCollection(coll, name, ObjectIdCtor) {
  const hybrid = HYBRID.has(name);
  const lab = (op) => {
    const l = resolve(`raw:${name}`, op); // null => system/SuperAdmin-count
    return l && ObjectIdCtor ? new ObjectIdCtor(String(l)) : l;
  };
  return {
    collectionName: name,
    find(filter = {}, opts) { const l = lab('find'); return coll.find(l ? scoped(filter, l, hybrid) : filter, opts); },
    findOne(filter = {}, opts) { const l = lab('findOne'); return coll.findOne(l ? scoped(filter, l, hybrid) : filter, opts); },
    countDocuments(filter = {}, opts) { const l = lab('countDocuments'); return coll.countDocuments(l ? scoped(filter, l, hybrid) : filter, opts); },
    distinct(key, filter = {}, opts) { const l = lab('distinct'); return coll.distinct(key, l ? scoped(filter, l, hybrid) : filter, opts); },
    aggregate(pipeline = [], opts) {
      const l = lab('aggregate');
      if (!l) return coll.aggregate(pipeline, opts);
      const m = hybrid ? { $or: [{ labId: l }, { labId: null }] } : { labId: l };
      return coll.aggregate([{ $match: m }, ...scopePipeline(pipeline, l)], opts);
    },
    insertOne(doc, opts) { const l = lab('create'); return coll.insertOne(l ? { ...doc, labId: l } : doc, opts); },
    insertMany(docs, opts) { const l = lab('insertMany'); return coll.insertMany(l ? docs.map((d) => ({ ...d, labId: l })) : docs, opts); },
    updateOne(filter, update, opts) { const l = lab('updateOne'); return coll.updateOne(l ? scoped(filter, l, false) : filter, l ? stripLabId(update) : update, opts); },
    updateMany(filter, update, opts) { const l = lab('updateMany'); return coll.updateMany(l ? scoped(filter, l, false) : filter, l ? stripLabId(update) : update, opts); },
    findOneAndUpdate(filter, update, opts) { const l = lab('findOneAndUpdate'); return coll.findOneAndUpdate(l ? scoped(filter, l, false) : filter, l ? stripLabId(update) : update, opts); },
    deleteOne(filter, opts) { const l = lab('deleteOne'); return coll.deleteOne(l ? scoped(filter, l, false) : filter, opts); },
    deleteMany(filter, opts) { const l = lab('deleteMany'); return coll.deleteMany(l ? scoped(filter, l, false) : filter, opts); },
    // index management is a deployment concern, not tenant data
    createIndexes(specs, opts) { return coll.createIndexes(specs, opts); },
    createIndex(spec, opts) { return coll.createIndex(spec, opts); },
  };
}

/** Wrap a native Db so that collection(name) is tenant-scoped. Pass the driver's ObjectId class. */
function wrapDb(db, ObjectIdCtor) {
  if (!db) return db;
  return {
    collection(name) { return wrapCollection(db.collection(name), name, ObjectIdCtor); },
    raw: db,
  };
}

/** Tenant-scoped access to a collection of the main Mongoose connection. */
function tenantRawCollection(name) {
  const mongoose = require('mongoose');
  if (!mongoose.connection.db) throw new TenantAccessError('Database not connected', 'DB_NOT_READY', 503);
  return wrapCollection(mongoose.connection.db.collection(name), name, mongoose.mongo.ObjectId);
}

module.exports = { wrapDb, wrapCollection, tenantRawCollection, scopePipeline };
