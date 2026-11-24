// Central security configuration.
// Phase 2 (BUG-033): no hardcoded fallback secrets. Missing mandatory configuration fails closed.

const MIN_SECRET_LENGTH = 32;

function getJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || !String(secret).trim()) {
    const err = new Error('JWT_SECRET is not configured. Refusing to sign or verify tokens.');
    err.code = 'SECURITY_CONFIG_MISSING';
    throw err;
  }
  return secret;
}

function getJwtExpiry() {
  return process.env.JWT_EXPIRES_IN || '24h';
}

/**
 * Validate mandatory security configuration at startup.
 * Exits the process when the configuration is unsafe (fail closed).
 */
function assertSecurityConfig({ exitOnError = true } = {}) {
  const problems = [];
  const warnings = [];
  if (!process.env.JWT_SECRET || !String(process.env.JWT_SECRET).trim()) {
    problems.push('JWT_SECRET is missing');
  } else if (String(process.env.JWT_SECRET).length < MIN_SECRET_LENGTH) {
    warnings.push(`JWT_SECRET is shorter than ${MIN_SECRET_LENGTH} characters; rotate to a longer random value`);
  }
  if (!process.env.MONGODB_URI) problems.push('MONGODB_URI is missing');

  warnings.forEach(w => console.warn('⚠️  [security] ' + w));
  if (problems.length) {
    problems.forEach(p => console.error('❌ [security] ' + p));
    if (exitOnError) {
      console.error('❌ [security] Startup aborted: mandatory security configuration missing.');
      process.exit(1);
    }
  }
  return { problems, warnings };
}

module.exports = { getJwtSecret, getJwtExpiry, assertSecurityConfig, MIN_SECRET_LENGTH };
