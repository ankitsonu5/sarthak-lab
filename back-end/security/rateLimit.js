// Minimal in-memory fixed-window rate limiter (no new dependencies).
// Suitable for a single Node process. For multi-instance deployments use a shared store (documented in Phase 2 handoff).

function rateLimit({ windowMs = 15 * 60 * 1000, max = 10, keyFn, name = 'default', message } = {}) {
  const hits = new Map();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.reset <= now) hits.delete(k);
  }, Math.min(windowMs, 60 * 1000));
  if (sweep.unref) sweep.unref();

  return function rateLimitMiddleware(req, res, next) {
    if (process.env.RATE_LIMIT_DISABLED === 'true' && process.env.NODE_ENV !== 'production') return next();
    const ip = req.ip || req.socket?.remoteAddress || 'unknown';
    let extra = '';
    try { extra = keyFn ? String(keyFn(req) || '') : ''; } catch { extra = ''; }
    const key = `${name}|${ip}|${extra.toLowerCase().slice(0, 200)}`;
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.reset <= now) { entry = { count: 0, reset: now + windowMs }; hits.set(key, entry); }
    entry.count += 1;
    res.setHeader('RateLimit-Limit', String(max));
    res.setHeader('RateLimit-Remaining', String(Math.max(0, max - entry.count)));
    if (entry.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((entry.reset - now) / 1000)));
      return res.status(429).json({ success: false, message: message || 'Too many requests. Please try again later.' });
    }
    next();
  };
}

module.exports = { rateLimit };
