// Strip MongoDB operator keys ($...) from request input (NoSQL injection defence).
// Defence in depth only: security-sensitive handlers additionally enforce primitive types.
// Express 5 req.query is a getter re-parsed on access and uses the "simple" parser (no nested objects),
// so the main risk is JSON bodies and route params.

function clean(value, depth = 0) {
  if (depth > 20) return undefined;
  if (Array.isArray(value)) return value.map(v => clean(v, depth + 1));
  if (value && typeof value === 'object' && !(value instanceof Date) && !Buffer.isBuffer(value)) {
    for (const key of Object.keys(value)) {
      // Operator keys are never legitimate client input for this application.
      if (key.startsWith('$')) { delete value[key]; continue; }
      value[key] = clean(value[key], depth + 1);
    }
  }
  return value;
}

function sanitizeRequest(req, _res, next) {
  if (req.body && typeof req.body === 'object') clean(req.body);
  if (req.params && typeof req.params === 'object') clean(req.params);
  next();
}

module.exports = { sanitizeRequest, clean };
