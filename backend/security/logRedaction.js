// Phase 2 (BUG-036): keep patient data (PHI) out of server logs.
// console.log/info/debug: object arguments (request bodies, documents, patient records) are replaced with a
// placeholder; plain strings/numbers are kept so operational messages still appear. console.warn/error keep
// Error objects (message + stack) but objects are redacted the same way.
// LOG_VERBOSE_PHI=true disables redaction for local debugging; it is refused in production.
const util = require('util');

function install() {
  if (process.env.LOG_VERBOSE_PHI === 'true') {
    if (process.env.NODE_ENV === 'production') {
      // eslint-disable-next-line no-console
      console.error('FATAL: LOG_VERBOSE_PHI=true is not allowed in production');
      process.exit(1);
    }
    return;
  }
  const redact = (a) => {
    if (a instanceof Error) return a;
    if (a && typeof a === 'object') return `[${Array.isArray(a) ? 'array' : 'object'} redacted]`;
    return a;
  };
  for (const m of ['log', 'info', 'debug', 'warn', 'error']) {
    const orig = console[m].bind(console);
    console[m] = (...args) => orig(...args.map(redact));
  }
  console.log.__redacting = true;
  return util;
}

module.exports = { install };
