// Phase 2, Stage B — global API gate (default deny).
// Mounted once:  app.use('/api', authGate)
//
// For every /api request it:
//   - rejects disabled maintenance endpoints (410)
//   - lets explicitly public endpoints through with a "public" security context
//   - otherwise requires a valid JWT, loads the user from the DB (active check, current role/lab),
//     loads the lab (active, approval, subscription), applies SuperAdmin restriction,
//     module gating and role rules
//   - runs the rest of the request inside an AsyncLocalStorage security context that the
//     tenant plugin uses to scope every query to the caller's lab
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('./config');
const { run } = require('./context');
const P = require('./policy');

let User; let Lab;
function models() {
  if (!User) User = require('../models/User');
  if (!Lab) Lab = require('../models/Lab');
}

function deny(res, status, code, message, extra = {}) {
  return res.status(status).json({ success: false, code, message, ...extra });
}

function labStatus(lab) {
  if (!lab || lab.isActive === false || lab.deletedAt) return { ok: false, code: 'LAB_INACTIVE', message: 'Laboratory account is inactive.' };
  if (lab.approvalStatus === 'suspended') return { ok: false, code: 'LAB_SUSPENDED', message: 'Laboratory account is suspended. Please contact the platform administrator.' };
  if (lab.approvalStatus === 'rejected') return { ok: false, code: 'LAB_REJECTED', message: 'Laboratory registration was rejected.' };
  if (lab.approvalStatus !== 'approved') return { ok: false, code: 'LAB_NOT_APPROVED', message: 'Your laboratory is pending approval by the platform administrator.' };
  return { ok: true };
}

function enabledModules(lab) {
  const m = Array.isArray(lab?.enabledModules) && lab.enabledModules.length ? lab.enabledModules : P.DEFAULT_MODULES;
  return new Set(['pathology', ...m]);
}

async function authGate(req, res, next) {
  const method = req.method.toUpperCase();
  // req.path is relative to the mount point; use the full path for policy matching.
  const p = (req.originalUrl || req.url).split('?')[0].replace(/\/{2,}/g, '/');

  if (method === 'OPTIONS') return next();

  if (P.matchList(P.DISABLED, method, p)) {
    return deny(res, 410, 'ENDPOINT_DISABLED', 'This maintenance endpoint is not available over the API.');
  }

  if (P.matchList(P.PUBLIC, method, p)) {
    return run({ public: true, reason: 'public-endpoint' }, () => next());
  }

  // ---- authentication ----
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  if (!token) return deny(res, 401, 'AUTH_REQUIRED', 'Authentication required');

  let decoded;
  try {
    decoded = jwt.verify(token, getJwtSecret());
  } catch {
    return deny(res, 401, 'TOKEN_INVALID', 'Invalid or expired token');
  }

  try {
    models();
    const user = await User.findById(decoded.userId).select('-password');
    if (!user || !user.isActive) return deny(res, 401, 'USER_INACTIVE', 'User not found or inactive');

    const isSuperAdmin = user.role === 'SuperAdmin';
    req.user = user;               // mongoose document (current role/lab from DB, never from token)
    req.isSuperAdmin = isSuperAdmin;

    if (isSuperAdmin) {
      if (!P.PLATFORM_ALLOWED_FOR_SUPERADMIN.some((re) => re.test(p))) {
        return deny(res, 403, 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED',
          'Platform administrators cannot access laboratory operational or clinical records.');
      }
      req.labId = null; req.lab = null;
      return run({ userId: String(user._id), role: user.role, labId: null, isSuperAdmin: true }, () => next());
    }

    // ---- laboratory context ----
    if (!user.labId) return deny(res, 403, 'LAB_CONTEXT_REQUIRED', 'Your account is not linked to a laboratory.');
    const lab = await Lab.findById(user.labId);
    const st = labStatus(lab);
    const statusExempt = P.matchList(P.STATUS_EXEMPT, method, p);
    if (!st.ok && !statusExempt) {
      return deny(res, 403, st.code, st.message, { approvalStatus: lab?.approvalStatus });
    }
    if (st.ok && !statusExempt && !P.matchList(P.SUBSCRIPTION_EXEMPT, method, p) && !lab.hasValidSubscription()) {
      return deny(res, 403, 'SUBSCRIPTION_INACTIVE', 'Your subscription is not active. Please renew to continue.', {
        subscriptionStatus: lab.subscriptionStatus, subscriptionPlan: lab.subscriptionPlan,
      });
    }

    const isMixed = P.MIXED.some((re) => re.test(p));
    if (!isMixed) {
      // module gating
      const mods = enabledModules(lab);
      const modRule = P.MODULE_RULES.find((r) => P.methodMatches(r.method, method) && r.path.test(p));
      if (modRule && !mods.has(modRule.module)) {
        return deny(res, 403, 'MODULE_DISABLED', `The '${modRule.module}' module is not enabled for this laboratory.`);
      }
      // role rules
      const roleRule = P.ROLE_RULES.find((r) => P.methodMatches(r.method, method) && r.path.test(p));
      const granted = roleRule && Array.isArray(roleRule.grantRoutes) && Array.isArray(user.allowedRoutes)
        && user.allowedRoutes.some((r) => typeof r === 'string' && roleRule.grantRoutes.some((re) => re.test(r)));
      if (roleRule && roleRule.roles && !roleRule.roles.includes(user.role) && !granted) {
        return deny(res, 403, 'ROLE_FORBIDDEN', 'You do not have permission to perform this action.');
      }
    }

    req.labId = user.labId;
    req.lab = lab;
    return run({ userId: String(user._id), role: user.role, labId: String(user.labId), isSuperAdmin: false }, () => next());
  } catch (e) {
    console.error('authGate error:', e && e.message);
    return deny(res, 500, 'AUTH_GATE_ERROR', 'Authorization check failed');
  }
}

module.exports = { authGate, labStatus, enabledModules };
