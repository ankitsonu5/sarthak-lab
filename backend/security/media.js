// Phase 2 (BUG-034, Stage B closure): private, tenant-scoped delivery of uploaded files.
//
// Uploaded images are referenced from <img src="/uploads/..."> tags, which cannot send the Bearer token.
// At login the server therefore also sets a short-lived, HttpOnly, SameSite=Strict cookie scoped to the
// /uploads path ("media session"). Every /uploads request must carry that cookie (or a Bearer token) for an
// active user of an active, approved lab, and the requested file must be referenced by a record the caller
// is allowed to see:
//   /uploads/doctors/<file>  -> a Doctor of the caller's lab (tenant plugin)          [SuperAdmin: denied]
//   /uploads/users/<file>    -> a User of the caller's lab, or the caller themself    [SuperAdmin: any user]
// Anything else is not served. There is no directory listing; path traversal is rejected.
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const { getJwtSecret, getJwtExpiry } = require('./config');
const { run } = require('./context');

const COOKIE = 'lab_media';
// backend/uploads holds all new uploads. The repository-root uploads/ folder is still read so that doctor
// images saved before the backend/ + frontend/ restructure (written to <cwd>/uploads) keep working.
const ROOTS = [path.resolve(__dirname, '..', 'uploads'), path.resolve(__dirname, '..', '..', 'uploads')];
const IMAGE_EXT = /\.(png|jpe?g|webp|gif)$/i;
const IMAGE_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif' };

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}

function cookieOptions(req) {
  const secure = process.env.NODE_ENV === 'production' || (req && req.secure);
  return { httpOnly: true, sameSite: 'strict', path: '/uploads', secure: !!secure };
}

function expiryMs() {
  const v = String(getJwtExpiry());
  const m = v.match(/^(\d+)\s*([smhd])?$/i);
  if (!m) return 24 * 3600 * 1000;
  const mult = { s: 1e3, m: 6e4, h: 36e5, d: 864e5 }[(m[2] || 's').toLowerCase()];
  return Number(m[1]) * mult;
}

/** Issue the media-session cookie for a freshly authenticated user. */
function issueMediaCookie(req, res, user) {
  const token = jwt.sign({ userId: String(user._id), purpose: 'media' }, getJwtSecret(), { expiresIn: Math.floor(expiryMs() / 1000) });
  res.cookie(COOKIE, token, { ...cookieOptions(req), maxAge: expiryMs() });
}
function clearMediaCookie(req, res) {
  res.clearCookie(COOKIE, cookieOptions(req));
}

function resolveFile(rel) {
  for (const root of ROOTS) {
    const abs = path.resolve(root, '.' + rel);
    if (!abs.startsWith(root + path.sep)) return null; // traversal
    if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return abs;
  }
  return null;
}

function notFound(res) { return res.status(404).json({ success: false, message: 'Not found' }); }

async function mediaGate(req, res) {
  try {
    // req.path is relative to the /uploads mount
    let rel;
    try { rel = decodeURIComponent(req.path); } catch { return notFound(res); }
    if (!/^\/[A-Za-z0-9_\-./]+$/.test(rel) || rel.includes('..') || !IMAGE_EXT.test(rel)) return notFound(res);

    // authentication: media cookie or Bearer token
    const header = req.headers.authorization || '';
    const raw = header.startsWith('Bearer ') ? header.slice(7).trim() : parseCookies(req.headers.cookie)[COOKIE];
    if (!raw) return res.status(401).json({ success: false, code: 'AUTH_REQUIRED', message: 'Authentication required' });
    let decoded;
    try { decoded = jwt.verify(raw, getJwtSecret()); } catch { return res.status(401).json({ success: false, code: 'TOKEN_INVALID', message: 'Invalid or expired session' }); }

    const User = require('../models/User');
    const Lab = require('../models/Lab');
    const user = await User.findById(decoded.userId).select('role labId isActive');
    if (!user || !user.isActive) return res.status(401).json({ success: false, code: 'USER_INACTIVE', message: 'User not found or inactive' });
    const isSuperAdmin = user.role === 'SuperAdmin';
    if (!isSuperAdmin) {
      const lab = user.labId ? await Lab.findById(user.labId).select('approvalStatus isActive deletedAt') : null;
      if (!lab || lab.isActive === false || lab.deletedAt || lab.approvalStatus !== 'approved') {
        return res.status(403).json({ success: false, code: 'LAB_NOT_ACTIVE', message: 'Laboratory is not active' });
      }
    }

    const urlPath = '/uploads' + rel;
    let allowed = false;
    if (rel.startsWith('/doctors/')) {
      if (!isSuperAdmin) {
        const Doctor = require('../models/Doctor');
        allowed = !!(await run({ userId: String(user._id), role: user.role, labId: String(user.labId), isSuperAdmin: false },
          async () => Doctor.exists({ imageUrl: urlPath })));
      }
    } else if (rel.startsWith('/users/')) {
      const owner = await User.findOne({ profilePicture: urlPath }).select('_id labId').lean();
      allowed = !!owner && (isSuperAdmin || String(owner._id) === String(user._id) || (owner.labId && String(owner.labId) === String(user.labId)));
    }
    if (!allowed) return notFound(res); // same answer for "other lab" and "does not exist"

    const abs = resolveFile(rel);
    if (!abs) return notFound(res);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store'); // never kept in the browser cache after logout
    res.setHeader('Content-Type', IMAGE_TYPES[path.extname(abs).toLowerCase()] || 'application/octet-stream');
    return res.sendFile(abs);
  } catch (e) {
    console.error('media gate error:', e && e.message);
    return res.status(500).json({ success: false, message: 'Failed to load file' });
  }
}

module.exports = { mediaGate, issueMediaCookie, clearMediaCookie, MEDIA_COOKIE: COOKIE };
