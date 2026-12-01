// Mongoose tenant-isolation plugin (Phase 2, Stage B).
//
// Applied explicitly to every tenant-owned model:   schema.plugin(tenantPlugin, { mode: 'tenant' | 'hybrid' })
//
//  mode 'tenant' : every document belongs to exactly one lab.
//  mode 'hybrid' : documents with labId null/absent are platform-wide vocabulary (read-only for labs);
//                  labs read global + own, and can only create/modify/delete their own.
//
// Guarantees (enforced server-side, never trusting client-supplied labId):
//  - queries, counts, distinct, updates, deletes and aggregates are filtered by the caller's labId
//  - new documents (save/insertMany/upsert) get the caller's labId
//  - updates cannot change labId
//  - global unique indexes are rewritten to per-lab compound unique indexes {labId, ...}
//  - no context => error (fail closed); SuperAdmin => count-only access (aggregate platform statistics)
const mongoose = require('mongoose');
const { getContext, TenantAccessError } = require('./context');

const QUERY_OPS = ['countDocuments', 'deleteMany', 'deleteOne', 'distinct', 'find', 'findOne',
  'findOneAndDelete', 'findOneAndReplace', 'findOneAndUpdate', 'replaceOne', 'updateMany', 'updateOne'];
const READ_OPS = new Set(['countDocuments', 'distinct', 'find', 'findOne']);
const WRITE_QUERY_OPS = new Set(['findOneAndUpdate', 'findOneAndReplace', 'replaceOne', 'updateMany', 'updateOne']);

function toObjectId(id) {
  try { return new mongoose.Types.ObjectId(String(id)); } catch { return null; }
}

/** Resolve the effective tenant for this operation or throw. Returns null for trusted system context. */
function resolve(modelName, op) {
  const ctx = getContext();
  if (!ctx) {
    throw new TenantAccessError(`Tenant context missing for ${modelName}.${op}`, 'TENANT_CONTEXT_MISSING', 500);
  }
  if (ctx.system) return null;
  if (ctx.isSuperAdmin) {
    if (op === 'countDocuments' || op === 'estimatedDocumentCount') return null; // aggregate statistics only
    throw new TenantAccessError('Platform administrators cannot access laboratory clinical/operational records', 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED');
  }
  if (!ctx.labId) {
    throw new TenantAccessError(`No laboratory context for ${modelName}.${op}`, 'LAB_CONTEXT_REQUIRED');
  }
  const oid = toObjectId(ctx.labId);
  if (!oid) throw new TenantAccessError('Invalid laboratory context', 'LAB_CONTEXT_INVALID');
  return oid;
}

function stripLabIdFromUpdate(update) {
  if (!update || typeof update !== 'object') return;
  delete update.labId;
  for (const k of ['$set', '$unset', '$setOnInsert', '$inc', '$push', '$addToSet', '$rename']) {
    if (update[k] && typeof update[k] === 'object') delete update[k].labId;
  }
}

function rewriteIndexesPerTenant(schema) {
  // field-level unique / index:{unique:true}
  for (const [p, st] of Object.entries(schema.paths)) {
    if (p === 'labId' || p === '_id') continue;
    const idx = st._index;
    const isUnique = (idx && typeof idx === 'object' && idx.unique) || st.options?.unique === true;
    if (!isUnique) continue;
    const opts = { unique: true };
    if (idx && typeof idx === 'object') {
      if (idx.sparse) opts.partialFilterExpression = { [p]: { $exists: true } };
      if (idx.partialFilterExpression) opts.partialFilterExpression = idx.partialFilterExpression;
    } else if (st.options?.sparse) {
      opts.partialFilterExpression = { [p]: { $exists: true } };
    }
    st._index = null;
    if (st.options) { st.options.unique = false; st.options.index = false; }
    schema.index({ labId: 1, [p]: 1 }, opts);
  }
  // schema-level unique compound indexes
  schema._indexes = schema._indexes.map(([fields, options]) => {
    if (options && options.unique && !Object.prototype.hasOwnProperty.call(fields, 'labId')) {
      return [{ labId: 1, ...fields }, options];
    }
    return [fields, options];
  });
}

function tenantPlugin(schema, { mode = 'tenant' } = {}) {
  const hybrid = mode === 'hybrid';
  if (!schema.path('labId')) {
    schema.add({ labId: { type: mongoose.Schema.Types.ObjectId, ref: 'Lab', index: true } });
  }
  rewriteIndexesPerTenant(schema);

  schema.pre(QUERY_OPS, function tenantQueryScope() {
    const modelName = this.model?.modelName || 'unknown';
    const op = this.op;
    const lab = resolve(modelName, op);
    if (!lab) return; // system or SuperAdmin count
    if (hybrid && READ_OPS.has(op)) {
      this.and([{ $or: [{ labId: lab }, { labId: null }] }]);
    } else {
      // Overrides any client-supplied labId in the filter.
      this.where({ labId: lab });
    }
    if (WRITE_QUERY_OPS.has(op)) {
      const upd = this.getUpdate();
      stripLabIdFromUpdate(upd);
      if (op === 'findOneAndReplace' || op === 'replaceOne') {
        if (upd && typeof upd === 'object') upd.labId = lab;
      }
    }
  });

  schema.pre('estimatedDocumentCount', function tenantEstimatedCount() {
    const lab = resolve(this.model?.modelName || 'unknown', 'estimatedDocumentCount');
    if (lab) {
      throw new TenantAccessError('estimatedDocumentCount is not tenant-scoped; use countDocuments', 'TENANT_UNSCOPED_OPERATION', 500);
    }
  });

  schema.pre('aggregate', function tenantAggregateScope() {
    const modelName = this._model?.modelName || 'unknown';
    const lab = resolve(modelName, 'aggregate');
    if (!lab) {
      const ctx = getContext();
      if (ctx && ctx.isSuperAdmin) throw new TenantAccessError('Platform administrators cannot aggregate laboratory records', 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED');
      return;
    }
    const match = hybrid ? { $or: [{ labId: lab }, { labId: null }] } : { labId: lab };
    // Stage C: scope $lookup/$unionWith/$facet sub-pipelines too (lazy require: tenantCollection requires this file)
    const { scopePipeline } = require('./tenantCollection');
    const pipe = this.pipeline();
    const scopedStages = scopePipeline(pipe.slice(), lab);
    pipe.splice(0, pipe.length, { $match: match }, ...scopedStages);
  });

  schema.pre('validate', function tenantDocScope() {
    const modelName = this.constructor?.modelName || 'unknown';
    const lab = resolve(modelName, this.isNew ? 'create' : 'save');
    if (!lab) return;
    if (this.isNew) {
      this.labId = lab;
    } else if (!this.labId || String(this.labId) !== String(lab)) {
      // hybrid global docs (labId null) are read-only for labs
      throw new TenantAccessError('Cannot modify a record that belongs to another laboratory or to the platform', 'TENANT_WRITE_DENIED');
    }
  });

  schema.pre('insertMany', function tenantInsertMany(next, docs) {
    try {
      const lab = resolve(this.modelName || 'unknown', 'insertMany');
      if (lab) {
        const list = Array.isArray(docs) ? docs : [docs];
        for (const d of list) if (d && typeof d === 'object') d.labId = lab;
      }
      next();
    } catch (e) { next(e); }
  });

  schema.pre('bulkWrite', function tenantBulkWrite(next, ops) {
    try {
      const lab = resolve(this.modelName || 'unknown', 'bulkWrite');
      if (lab && Array.isArray(ops)) {
        for (const op of ops) {
          const [kind] = Object.keys(op);
          const body = op[kind];
          if (kind === 'insertOne') { body.document = { ...(body.document || {}), labId: lab }; continue; }
          body.filter = { ...(body.filter || {}), labId: lab };
          if (body.update) stripLabIdFromUpdate(body.update);
          if (body.replacement) body.replacement.labId = lab;
        }
      }
      next();
    } catch (e) { next(e); }
  });

  schema.statics.__tenantMode = mode;
}

module.exports = { tenantPlugin, resolve, toObjectId };
