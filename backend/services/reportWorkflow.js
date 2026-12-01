// Phase 2, Stage C — pathology report lifecycle and server-authoritative result flags.
//
// Lifecycle:  (results saved) 'Pending Verification'  --verify-->  'Verified'
//             A clinical edit (result value or patient age/sex) of a Verified report re-opens it
//             ('Pending Verification'), keeping the previous verification in verificationHistory.
// Legacy reports saved before Stage C carry reportStatus 'Completed' (or none). They were never verified
// and are treated exactly like 'Pending Verification'. Nothing is migrated automatically.

const { ObjectId } = require('mongodb');
const { evaluate, ABNORMAL_FLAGS, FLAGS } = require('./referenceRanges');

const STATUS = Object.freeze({ PENDING: 'Pending Verification', VERIFIED: 'Verified' });

// Roles allowed to verify by default. A LabAdmin can grant verification to any other (custom) role via the
// "Report verification" page grant (see security/policy.js). Technicians/receptionists cannot verify by default.
const VERIFY_ROLES = ['LabAdmin', 'Admin', 'Pathologist'];

// Body fields that the client may never set directly (server-owned).
const SERVER_OWNED = ['_id', 'labId', 'reportId', 'reportType', 'reportStatus', 'createdAt', 'createdBy', 'createdById',
  'updatedAt', 'verifiedBy', 'verifiedAt', 'verificationHistory', 'editHistory', 'isEdited', 'lastEditedAt',
  'lastEditedBy', 'lastEditedById', 'invoiceRef', 'editedBy', 'updatedBy'];

function stripServerOwned(body) {
  const out = { ...(body || {}) };
  for (const k of SERVER_OWNED) delete out[k];
  return out;
}

function actor(req) {
  const u = req.user || {};
  const name = [u.firstName, u.lastName].filter(Boolean).join(' ').trim() || u.name || u.email || 'Unknown user';
  return { userId: String(u._id || u.id || ''), name, role: u.role || '' };
}

function isVerified(report) { return (report && report.reportStatus) === STATUS.VERIFIED; }

function walkParams(testResults, fn) {
  for (const t of Array.isArray(testResults) ? testResults : []) {
    const visit = (p) => { if (!p || typeof p !== 'object') return; fn(p, t); (p.subParameters || []).forEach(visit); };
    (t?.parameters || []).forEach(visit);
  }
}

const oid = (v) => { try { return v && ObjectId.isValid(String(v)) ? new ObjectId(String(v)) : null; } catch { return null; } };

/**
 * Replace every parameter's flag/range with values derived ONLY from the lab's configured TestDefinitions.
 * Mutates and returns testResults. `db` is the tenant-scoped wrapper (only this lab's definitions are visible).
 */
async function applyConfiguredRanges(db, testResults, patient) {
  const ids = new Set();
  for (const t of Array.isArray(testResults) ? testResults : []) if (t?.testDefinitionId) ids.add(String(t.testDefinitionId));
  walkParams(testResults, (p) => { if (p.parameterId) ids.add(String(p.parameterId)); });
  const oids = [...ids].map(oid).filter(Boolean);

  const defs = oids.length
    ? await db.collection('testdefinitions').find({ $or: [{ _id: { $in: oids } }, { 'parameters._id': { $in: oids } }] }).toArray()
    : [];
  const tdById = new Map(); const paramById = new Map();
  for (const td of defs) {
    tdById.set(String(td._id), td);
    for (const p of td.parameters || []) paramById.set(String(p._id), p);
  }
  const norm = (s) => String(s || '').trim().toUpperCase();

  for (const t of Array.isArray(testResults) ? testResults : []) {
    const td = t?.testDefinitionId ? tdById.get(String(t.testDefinitionId)) : null;
    const visit = (p) => {
      if (!p || typeof p !== 'object') return;
      let def = null;
      if (p.parameterId) def = paramById.get(String(p.parameterId)) || tdById.get(String(p.parameterId)) || null;
      if (!def && td) {
        const params = (td.parameters || []).filter((x) => !x.removed);
        def = params.find((x) => norm(x.name) === norm(p.name)) || null;
        if (!def && params.length === 0 && norm(td.name) === norm(p.name)) def = td; // single test: test = parameter
      }
      const hasChildren = Array.isArray(p.subParameters) && p.subParameters.length > 0;
      if (def) {
        const r = evaluate(p.result, def, patient);
        Object.assign(p, { status: r.flag, normalRange: r.normalRange, rangeSource: r.rangeSource, lowerValue: r.lowerValue,
          upperValue: r.upperValue, textValue: r.textValue, normalRemark: r.normalRemark, isAbnormal: ABNORMAL_FLAGS.has(r.flag) });
      } else if (!hasChildren) {
        // Not linked to the lab's configuration: never print a range or a flag that did not come from it.
        const has = !(p.result === undefined || p.result === null || String(p.result).trim() === '');
        Object.assign(p, { status: has ? FLAGS.NOT_EVALUATED : FLAGS.PENDING, normalRange: '', rangeSource: 'unlinked',
          lowerValue: '', upperValue: '', isAbnormal: false });
      }
      (p.subParameters || []).forEach(visit);
    };
    (t?.parameters || []).forEach(visit);
  }
  return testResults;
}

/** Fingerprint of everything that affects clinical meaning: result values and the patient's age/sex. */
function clinicalFingerprint(report) {
  const vals = [];
  walkParams(report?.testResults, (p, t) => vals.push(`${t?.testName || ''}|${p.name || ''}|${String(p.result ?? '').trim()}`));
  const pd = report?.patientData || {};
  return JSON.stringify({ vals, age: String(pd.age ?? ''), ageIn: String(pd.ageIn ?? ''), gender: String(pd.gender ?? '').toLowerCase() });
}

function countResults(report) {
  let entered = 0; let blank = 0;
  walkParams(report?.testResults, (p) => {
    if (Array.isArray(p.subParameters) && p.subParameters.length) return;
    if (p.excludeFromPrint) return;
    if (p.result === undefined || p.result === null || String(p.result).trim() === '') blank += 1; else entered += 1;
  });
  return { entered, blank };
}

module.exports = { STATUS, VERIFY_ROLES, stripServerOwned, actor, isVerified, applyConfiguredRanges, clinicalFingerprint, countResults };
