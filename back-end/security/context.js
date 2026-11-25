// Request-scoped security context (AsyncLocalStorage).
// Set by authGate for every /api request; read by the tenant plugin and raw-collection wrapper.
const { AsyncLocalStorage } = require('async_hooks');

const als = new AsyncLocalStorage();

/**
 * ctx = {
 *   userId, role, labId (string|null), isSuperAdmin (bool),
 *   system (bool)  – trusted server-side task, no tenant scoping
 *   public (bool)  – unauthenticated request; tenant data access forbidden unless runAsLab() is used
 * }
 */
function getContext() { return als.getStore() || null; }
function run(ctx, fn) { return als.run(Object.freeze({ ...ctx }), fn); }
function runAsSystem(fn, reason = 'system') { return run({ system: true, reason }, fn); }
/** Explicit tenant context for trusted server code (e.g. public self-registration resolved by lab code). */
function runAsLab(labId, fn, reason = 'lab-task') { return run({ labId: String(labId), system: false, reason }, fn); }

class TenantAccessError extends Error {
  constructor(message, code = 'TENANT_ACCESS_DENIED', status = 403) {
    super(message);
    this.name = 'TenantAccessError';
    this.code = code;
    this.status = status;
  }
}

module.exports = { als, getContext, run, runAsSystem, runAsLab, TenantAccessError };
