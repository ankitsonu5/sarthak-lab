const crypto = require('crypto');

// Symmetric encryption for storing SMTP passwords (app passwords) per-user
// Uses AES-256-GCM with a key derived from EMAIL_SECRET or JWT_SECRET
// Phase 2 (BUG-033): no hardcoded fallback. Key derivation is unchanged for existing deployments
// (EMAIL_SECRET, else JWT_SECRET). IMPORTANT: set EMAIL_SECRET to the current JWT_SECRET value
// BEFORE rotating JWT_SECRET, otherwise stored SMTP passwords cannot be decrypted.
let _key = null;
function getKey() {
  if (_key) return _key;
  const material = process.env.EMAIL_SECRET || process.env.JWT_SECRET;
  if (!material) throw new Error('EMAIL_SECRET/JWT_SECRET not configured; cannot encrypt or decrypt SMTP credentials');
  _key = crypto.createHash('sha256').update(material).digest();
  return _key;
}

function encrypt(plainText = '') {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Store as base64: iv(12) + tag(16) + ciphertext
  return Buffer.concat([iv, tag, enc]).toString('base64');
}

function decrypt(payload = '') {
  const buf = Buffer.from(String(payload), 'base64');
  const iv = buf.slice(0, 12);
  const tag = buf.slice(12, 28);
  const data = buf.slice(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(), iv);
  decipher.setAuthTag(tag);
  const dec = Buffer.concat([decipher.update(data), decipher.final()]);
  return dec.toString('utf8');
}

module.exports = { encrypt, decrypt };

