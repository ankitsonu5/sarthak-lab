// Audit safety preload: neutralise outbound email. Loaded via --require; no source changes.
const Module = require('module'); const fs = require('fs'); const path = require('path');
const LOG = path.join(__dirname, 'captured-emails.log');
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  const m = origLoad.apply(this, arguments);
  if (request === 'nodemailer' && !m.__auditPatched) {
    const orig = m.createTransport.bind(m);
    m.createTransport = function () {
      const t = orig({ jsonTransport: true });
      const send = t.sendMail.bind(t);
      t.sendMail = async (opts) => { const r = await send(opts); fs.appendFileSync(LOG, new Date().toISOString()+' '+JSON.stringify({to:opts.to,subject:opts.subject})+'\n'); return r; };
      t.verify = async () => true;
      return t;
    };
    m.__auditPatched = true;
  }
  return m;
};
console.log('[audit] offline preload active: nodemailer -> jsonTransport');
