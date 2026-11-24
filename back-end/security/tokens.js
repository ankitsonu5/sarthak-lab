// Secure one-time tokens for password reset and account invitation.
// Phase 2 (BUG-003, BUG-028):
//  - raw token is only ever sent to the user (email link); DB stores a SHA-256 digest
//  - tokens are bound to a purpose ('reset' | 'invite') and an expiry
//  - consumption is atomic (findOneAndUpdate + $unset) => single use, no replay, no race
//  - token input must be a plain hex string (blocks NoSQL operator injection such as {"$ne": null})

const crypto = require('crypto');

const PURPOSES = Object.freeze({ RESET: 'reset', INVITE: 'invite' });
const TOKEN_BYTES = 32;
const TOKEN_PATTERN = /^[a-f0-9]{64}$/;

function digest(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken), 'utf8').digest('hex');
}

function generateRawToken() {
  return crypto.randomBytes(TOKEN_BYTES).toString('hex');
}

/** Returns fields to set on a User document plus the raw token for the email link. */
function buildTokenFields(purpose, ttlMs) {
  if (!Object.values(PURPOSES).includes(purpose)) throw new Error('Invalid token purpose');
  const raw = generateRawToken();
  return {
    raw,
    fields: {
      passwordResetToken: digest(raw),
      passwordResetPurpose: purpose,
      passwordResetExpires: new Date(Date.now() + ttlMs)
    }
  };
}

function isWellFormedToken(raw) {
  return typeof raw === 'string' && TOKEN_PATTERN.test(raw);
}

/**
 * Atomically consume a token. Returns the user document (password field excluded) or null.
 * The token fields are removed in the same operation, so a token can be used once only.
 */
async function consumeToken(User, raw, purpose) {
  if (!isWellFormedToken(raw)) return null;
  if (!Object.values(PURPOSES).includes(purpose)) return null;
  return User.findOneAndUpdate(
    {
      passwordResetToken: digest(raw),
      passwordResetPurpose: purpose,
      passwordResetExpires: { $gt: new Date() }
    },
    { $unset: { passwordResetToken: 1, passwordResetPurpose: 1, passwordResetExpires: 1 } },
    { new: true }
  );
}

function validateNewPassword(pw) {
  if (typeof pw !== 'string') return 'Password must be a string';
  const p = pw.trim();
  if (p.length < 8) return 'Password must be at least 8 characters';
  if (p.length > 128) return 'Password is too long';
  return null;
}

module.exports = { PURPOSES, digest, buildTokenFields, consumeToken, isWellFormedToken, validateNewPassword };
