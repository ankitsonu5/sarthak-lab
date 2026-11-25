// Public patient self-registration.
//
// Phase 2 (BUG-029, BUG-014, Stage E):
//  - Records are stored in MongoDB (SelfRegistration model, tenant-scoped) — NOT in the Git-tracked
//    file back-end/database/self-registrations.json. The legacy file is no longer read or written
//    (left untouched; see audit/phase-2/SELF_REGISTRATION_FIX_REPORT.md for the migration dry run).
//  - Public submission requires a valid, approved, active laboratory (by labCode or lab id).
//  - Input validation, per-IP rate limiting and duplicate-submission prevention.
//  - Reading registrations requires authentication (global authGate) and is limited to the caller's lab.
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const Lab = require('../models/Lab');
const SelfRegistration = require('../models/SelfRegistration');
const { runAsLab } = require('../security/context');
const { rateLimit } = require('../security/rateLimit');

let sendEmail = null;
try { ({ sendEmail } = require('../utils/mailer')); } catch { sendEmail = null; }

const submitLimiter = rateLimit({ name: 'self-register', windowMs: 60 * 60 * 1000, max: 20 });
const DUPLICATE_WINDOW_MS = 30 * 60 * 1000;

// Only plain strings/numbers are accepted; objects/arrays (e.g. stripped operator payloads) become ''.
const str = (v, max) => ((typeof v === 'string' || typeof v === 'number') ? String(v) : '').trim().slice(0, max);
const esc = (s) => String(s || '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PHONE_RE = /^[0-9+\-\s()]{7,20}$/;
const ALLOWED_GENDER = new Set(['', 'Male', 'Female', 'Other', 'male', 'female', 'other', 'M', 'F', 'O']);

function validate(body) {
  const p = body || {};
  const v = {
    firstName: str(p.firstName, 100), lastName: str(p.lastName, 100), phone: str(p.phone, 20),
    gender: str(p.gender, 20), age: str(p.age, 10), address: str(p.address, 500), city: str(p.city, 100),
    preferredDate: str(p.preferredDate, 20), preferredTime: str(p.preferredTime, 20),
    testsNote: str(p.testsNote, 500), homeCollection: p.homeCollection === true || p.homeCollection === 'true',
  };
  const errors = [];
  if (v.firstName.length < 2) errors.push('First name is required');
  if (!PHONE_RE.test(v.phone) || v.phone.replace(/\D/g, '').length < 7) errors.push('A valid phone number is required');
  if (!ALLOWED_GENDER.has(v.gender)) errors.push('Invalid gender');
  if (v.age && !/^\d{1,3}$/.test(v.age)) errors.push('Age must be a number');
  if (v.preferredDate && !/^\d{4}-\d{2}-\d{2}$/.test(v.preferredDate)) errors.push('Preferred date must be YYYY-MM-DD');
  return { v, errors };
}

async function findAcceptingLab({ labCode, labId }) {
  const q = labCode ? { labCode: String(labCode).trim() } : { _id: labId };
  const lab = await Lab.findOne(q).select('_id labCode labName email approvalStatus isActive deletedAt subscriptionStatus subscriptionPlan trialEndsAt subscriptionEndsAt');
  if (!lab || lab.isActive === false || lab.deletedAt || lab.approvalStatus !== 'approved' || !lab.hasValidSubscription()) return null;
  return lab;
}

async function submit(req, res, lookup) {
  try {
    const lab = await findAcceptingLab(lookup);
    // Same response for unknown and inactive labs (no lab enumeration)
    if (!lab) return res.status(404).json({ success: false, message: 'This registration link is not active.' });

    const { v, errors } = validate(req.body);
    if (errors.length) return res.status(400).json({ success: false, message: errors.join('; ') });

    const dedupeKey = crypto.createHash('sha256')
      .update(`${lab._id}|${v.phone.replace(/\D/g, '')}|${v.preferredDate}|${v.firstName.toLowerCase()}`).digest('hex');

    const result = await runAsLab(lab._id, async () => {
      const dup = await SelfRegistration.findOne({ dedupeKey, createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } }).select('publicId').lean();
      if (dup) return { duplicate: true, publicId: dup.publicId };
      const doc = await SelfRegistration.create({
        ...v, labCode: lab.labCode, dedupeKey,
        publicId: `sr_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
      });
      return { duplicate: false, publicId: doc.publicId };
    }, 'public-self-registration');

    if (!result.duplicate) {
      try {
        const to = lab.email || process.env.SELF_REG_NOTIFY_TO;
        if (sendEmail && to) {
          await sendEmail({
            to,
            subject: `New Self-Registration (${lab.labCode})`,
            html: `<h3>New self-registration received</h3>
              <p><b>Name:</b> ${esc(v.firstName)} ${esc(v.lastName)}</p>
              <p><b>Phone:</b> ${esc(v.phone)}</p>
              <p><b>Preferred Slot:</b> ${esc(v.preferredDate) || '-'} ${esc(v.preferredTime)}</p>
              <p><i>Sign in to the lab system to view the full request.</i></p>`,
            text: `New self-registration: ${v.firstName} ${v.lastName}. Sign in to view details.`,
          });
        }
      } catch (e) { console.warn('Self-registration notification skipped:', e?.message); }
    }

    return res.json({
      success: true,
      message: result.duplicate ? 'This request was already received.' : 'Self-registration submitted',
      duplicate: result.duplicate,
      data: { id: result.publicId },
    });
  } catch (e) {
    console.error('Self-registration error:', e?.message);
    return res.status(500).json({ success: false, message: 'Internal error' });
  }
}

// ---- public submission (allowlisted in security/policy.js) ----
router.post('/by-code/:labCode', submitLimiter, (req, res) => submit(req, res, { labCode: str(req.params.labCode, 40) }));
router.post('/:labId', submitLimiter, (req, res) => {
  if (!/^[a-fA-F0-9]{24}$/.test(String(req.params.labId))) return res.status(404).json({ success: false, message: 'This registration link is not active.' });
  return submit(req, res, { labId: req.params.labId });
});
// Legacy lab-less POST / is disabled in policy.js (no tenant can be determined).

// ---- staff access (authenticated; tenant plugin limits results to the caller's lab) ----
function toItem(d) {
  return {
    id: d.publicId, labId: String(d.labId), labCode: d.labCode, createdAt: d.createdAt,
    firstName: d.firstName, lastName: d.lastName, phone: d.phone, gender: d.gender, age: d.age,
    address: d.address, city: d.city, preferredDate: d.preferredDate, preferredTime: d.preferredTime,
    testsNote: d.testsNote, homeCollection: d.homeCollection, status: d.status,
  };
}
async function listRecent(req, res) {
  try {
    const docs = await SelfRegistration.find({}).sort({ createdAt: -1 }).limit(20).lean();
    return res.json({ success: true, items: docs.map(toItem) });
  } catch (e) {
    console.error('Self-registration list error:', e?.message);
    return res.status(500).json({ success: false, items: [], message: 'Failed to load registrations' });
  }
}
// The lab identifier in these legacy URLs is ignored: results always come from the caller's own lab.
router.get('/recent', listRecent);
router.get('/by-code/:labCode/recent', listRecent);
router.get('/:labId/recent', listRecent);

router.patch('/:publicId/status', async (req, res) => {
  try {
    const status = String((req.body && req.body.status) || '');
    if (!['new', 'contacted', 'registered', 'dismissed'].includes(status)) {
      return res.status(400).json({ success: false, message: 'Invalid status' });
    }
    const doc = await SelfRegistration.findOneAndUpdate({ publicId: String(req.params.publicId) }, { $set: { status } }, { new: true }).lean();
    if (!doc) return res.status(404).json({ success: false, message: 'Not found' });
    return res.json({ success: true, item: toItem(doc) });
  } catch (e) {
    return res.status(500).json({ success: false, message: 'Failed to update status' });
  }
});

module.exports = router;
