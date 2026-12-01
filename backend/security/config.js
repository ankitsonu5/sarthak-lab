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

  // Phase 2 (Stage B closure): TLS certificate verification must never be disabled globally.
  // NODE_TLS_REJECT_UNAUTHORIZED=0 makes every outbound TLS connection (SMTP, payment gateway, Atlas)
  // accept forged certificates. Production refuses to start; elsewhere verification is re-enabled for this
  // process unless ALLOW_INSECURE_TLS=true is set explicitly for local debugging.
  const tls = enforceTlsVerification();
  if (tls.problem) problems.push(tls.problem);
  if (tls.warning) warnings.push(tls.warning);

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

function enforceTlsVerification(env = process.env) {
  if (env.NODE_TLS_REJECT_UNAUTHORIZED !== '0') return {};
  if (env.NODE_ENV === 'production') {
    return { problem: 'NODE_TLS_REJECT_UNAUTHORIZED=0 (TLS certificate verification disabled) is not allowed in production' };
  }
  if (env.ALLOW_INSECURE_TLS === 'true') {
    return { warning: 'TLS certificate verification is DISABLED (NODE_TLS_REJECT_UNAUTHORIZED=0, ALLOW_INSECURE_TLS=true). Local debugging only.' };
  }
  env.NODE_TLS_REJECT_UNAUTHORIZED = '1'; // Node reads this per connection: verification is restored for this process
  return { warning: 'NODE_TLS_REJECT_UNAUTHORIZED=0 was set in the environment; TLS certificate verification has been re-enabled for this process. Remove the variable from the environment.' };
}

module.exports = { getJwtSecret, getJwtExpiry, assertSecurityConfig, enforceTlsVerification, MIN_SECRET_LENGTH };
