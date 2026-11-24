// Phase 2 audit safety preload (loaded with `node --require`). No application source changes.
// 1) Refuse to run unless MONGODB_URI points at localhost.
// 2) Replace nodemailer transports with an offline JSON transport and record metadata only.
// 3) Block outbound HTTP(S) to non-local hosts (WhatsApp/SMS/payment gateways) and record attempts.
const Module = require('module');
const fs = require('fs');
const path = require('path');

const uri = process.env.MONGODB_URI || '';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(uri)) {
  console.error('[audit-preload] REFUSING TO START: MONGODB_URI is not a local database');
  process.exit(97);
}
const dir = process.env.AUDIT_CAPTURE_DIR || path.join(process.cwd(), 'audit', 'phase-2', 'evidence');
fs.mkdirSync(dir, { recursive: true });
const LOG = path.join(dir, 'blocked-outbound.log');
const note = (o) => fs.appendFileSync(LOG, new Date().toISOString() + ' ' + JSON.stringify(o) + '\n');

const origLoad = Module._load;
Module._load = function (request) {
  const m = origLoad.apply(this, arguments);
  if (request === 'nodemailer' && !m.__auditPatched) {
    const orig = m.createTransport.bind(m);
    m.createTransport = function () {
      const t = orig({ jsonTransport: true });
      const send = t.sendMail.bind(t);
      t.sendMail = async (opts) => { note({ kind: 'email', to: '[redacted]', subject: String(opts.subject || '').slice(0, 80) }); return send(opts); };
      t.verify = async () => true;
      return t;
    };
    m.__auditPatched = true;
  }
  return m;
};

for (const modName of ['http', 'https']) {
  const mod = require(modName);
  const origReq = mod.request;
  mod.request = function (opts, ...rest) {
    const host = typeof opts === 'string' ? new URL(opts).hostname : (opts && (opts.hostname || opts.host || (opts.href && new URL(opts.href).hostname))) || '';
    if (host && !/^(127\.0\.0\.1|localhost|::1)$/.test(String(host).replace(/:\d+$/, ''))) {
      note({ kind: 'http-blocked', module: modName, host });
      throw new Error('[audit-preload] outbound network blocked: ' + host);
    }
    return origReq.call(this, opts, ...rest);
  };
}
console.log('[audit-preload] active: local DB only, email captured, external HTTP blocked');
