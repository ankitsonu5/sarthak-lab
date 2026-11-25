// Phase 2 (BUG-034): restricted image uploads.
// - raster images only (no SVG/HTML: uploads are served from the application origin => stored XSS)
// - MIME type AND extension must both be on the whitelist
// - the stored extension is derived from the validated MIME type, never from the client file name
// - random file names, size limit
const multer = require('multer');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const IMAGE_TYPES = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif' };
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.webp', '.gif']);
const MAX_IMAGE_BYTES = Math.max(64 * 1024, parseInt(process.env.UPLOAD_MAX_IMAGE_BYTES || String(2 * 1024 * 1024), 10));

function imageUpload({ dir, prefix = 'img' }) {
  fs.mkdirSync(dir, { recursive: true });
  return multer({
    storage: multer.diskStorage({
      destination: (req, file, cb) => cb(null, dir),
      filename: (req, file, cb) => cb(null, `${prefix}-${Date.now()}-${crypto.randomBytes(8).toString('hex')}${IMAGE_TYPES[file.mimetype]}`),
    }),
    limits: { fileSize: MAX_IMAGE_BYTES, files: 1, fields: 50 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(String(file.originalname || '')).toLowerCase();
      if (IMAGE_TYPES[file.mimetype] && IMAGE_EXT.has(ext)) return cb(null, true);
      const err = new Error('Only JPG, PNG, WEBP or GIF images are allowed');
      err.status = 400; err.code = 'UPLOAD_TYPE_NOT_ALLOWED';
      return cb(err);
    },
  });
}

/** Express error handler fragment for multer/upload errors (returns true if handled). */
function handleUploadError(err, res) {
  if (!err) return false;
  if (err instanceof multer.MulterError) {
    res.status(400).json({ success: false, code: err.code, message: err.code === 'LIMIT_FILE_SIZE' ? `File too large (max ${Math.round(MAX_IMAGE_BYTES / 1024)} KB)` : err.message });
    return true;
  }
  if (err.code === 'UPLOAD_TYPE_NOT_ALLOWED') {
    res.status(400).json({ success: false, code: err.code, message: err.message });
    return true;
  }
  return false;
}

/** Validate an image data URL (logo/signature stored inline). Empty string allowed. */
const DATA_URL_RE = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=\s]+$/;
function isSafeImageDataUrl(v, maxBytes = MAX_IMAGE_BYTES * 1.4) {
  if (v == null || v === '') return true;
  const s = String(v);
  return s.length <= maxBytes && DATA_URL_RE.test(s);
}

module.exports = { imageUpload, handleUploadError, isSafeImageDataUrl, MAX_IMAGE_BYTES };
