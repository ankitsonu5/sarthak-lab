// Stage B/E — public self-registration (BUG-029, BUG-014).
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-selfreg.js
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { ROOT, api, db, suite, closeDb } = require('../lib');
const { world } = require('../fixtures');
const { stateWorld } = require('../fixtures-states');

const S = suite('stageB-selfreg');
const T = (id, title, fn) => S.t(id, { title, area: 'self-registration' }, fn);
const FILE = path.join(ROOT, 'back-end', 'database', 'self-registrations.json');
const sha = () => (fs.existsSync(FILE) ? crypto.createHash('sha256').update(fs.readFileSync(FILE)).digest('hex') : 'absent');

(async () => {
  const W = await world();
  const SW = await stateWorld();
  const d = await db();
  const fileBefore = sha();
  const n = Date.now().toString().slice(-6);
  const valid = (x = {}) => ({ firstName: `Selfreg${n}`, lastName: 'Synthetic', phone: '9300' + n, gender: 'Female', age: '30', preferredDate: '2026-12-01', preferredTime: '10:00', testsNote: 'synthetic', homeCollection: true, ...x });

  let idA;
  await T('B-S-01', 'valid lab code: anonymous submission stored in MongoDB under that lab', async () => {
    const r = await api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid() });
    const doc = await d.collection('selfregistrations').findOne({ firstName: `Selfreg${n}` });
    idA = r.data.data && r.data.data.id;
    return { pass: r.status === 200 && doc && String(doc.labId) === String(W.A.lab._id) && doc.publicId === idA, actual: `status=${r.status} stored=${!!doc} labId=${doc && (String(doc.labId) === String(W.A.lab._id) ? 'A' : 'OTHER')} id=${idA}` };
  });

  await T('B-S-02', 'submission by lab id (legacy link format) also works and is lab-scoped', async () => {
    const r = await api('POST', `/api/self-registration/${W.B.lab._id}`, { body: valid({ firstName: `SelfregB${n}`, phone: '9301' + n }) });
    const doc = await d.collection('selfregistrations').findOne({ firstName: `SelfregB${n}` });
    return { pass: r.status === 200 && doc && String(doc.labId) === String(W.B.lab._id), actual: `status=${r.status} labId=${doc && (String(doc.labId) === String(W.B.lab._id) ? 'B' : 'OTHER')}` };
  });

  await T('B-S-03', 'invalid lab code / unknown lab id / pending / suspended / rejected / expired lab => 404 with identical message (no enumeration), nothing stored', async () => {
    const rs = await Promise.all([
      api('POST', '/api/self-registration/by-code/NOSUCHLAB1', { body: valid({ firstName: `Bad1${n}` }) }),
      api('POST', '/api/self-registration/0123456789abcdef01234567', { body: valid({ firstName: `Bad2${n}` }) }),
      api('POST', `/api/self-registration/by-code/${SW.C.lab.labCode}`, { body: valid({ firstName: `Bad3${n}` }) }),
      api('POST', `/api/self-registration/by-code/${SW.E.lab.labCode}`, { body: valid({ firstName: `Bad4${n}` }) }),
      api('POST', `/api/self-registration/by-code/${SW.D.lab.labCode}`, { body: valid({ firstName: `Bad5${n}` }) }),
      api('POST', `/api/self-registration/by-code/${SW.F.lab.labCode}`, { body: valid({ firstName: `Bad6${n}` }) }),
    ]);
    const malformed = await api('POST', '/api/self-registration/not-an-id', { body: valid({ firstName: `Bad7${n}` }) }); // not on the public allowlist
    const msgs = new Set(rs.map((r) => r.data.message));
    const stored = await d.collection('selfregistrations').countDocuments({ firstName: { $regex: `^Bad\\d${n}$` } });
    return { pass: rs.every((r) => r.status === 404) && msgs.size === 1 && malformed.status === 401 && stored === 0, actual: `statuses=${rs.map((r) => r.status)} distinctMessages=${msgs.size} malformed-id (not public)=${malformed.status} stored=${stored}` };
  });

  await T('B-S-04', 'legacy lab-less POST /api/self-registration is disabled (410)', async () => {
    const r = await api('POST', '/api/self-registration', { body: valid({ firstName: `NoLab${n}` }) });
    return { pass: r.status === 410, actual: `status=${r.status}` };
  });

  await T('B-S-05', 'input validation: missing name, bad phone, bad age, bad date, bad gender => 400; NoSQL operator payload stripped', async () => {
    const rs = await Promise.all([
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ firstName: '' }) }),
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ phone: 'abc' }) }),
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ age: 'old' }) }),
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ preferredDate: '01/12/2026' }) }),
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ gender: '<script>' }) }),
      api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ firstName: { $gt: '' } }) }),
    ]);
    return { pass: rs.every((r) => r.status === 400), actual: rs.map((r) => r.status).join(',') };
  });

  await T('B-S-06', 'duplicate submission (same lab, phone, name, date within 30 min) is not stored twice', async () => {
    const before = await d.collection('selfregistrations').countDocuments({ firstName: `Selfreg${n}` });
    const r = await api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid() });
    const after = await d.collection('selfregistrations').countDocuments({ firstName: `Selfreg${n}` });
    return { pass: r.status === 200 && r.data.duplicate === true && r.data.data.id === idA && before === after, actual: `status=${r.status} duplicate=${r.data.duplicate} sameId=${r.data.data && r.data.data.id === idA} count ${before}->${after}` };
  });

  await T('B-S-07', 'staff read: authenticated Lab A sees its own submissions only — via every list URL, including other labs\' codes/ids', async () => {
    const urls = ['/api/self-registration/recent', `/api/self-registration/by-code/${W.A.lab.labCode}/recent`, `/api/self-registration/by-code/${W.B.lab.labCode}/recent`, `/api/self-registration/${W.B.lab._id}/recent`];
    const res = [];
    for (const u of urls) {
      const r = await api('GET', u, { token: W.A.token });
      const items = r.data.items || [];
      res.push({ u, status: r.status, n: items.length, foreign: items.filter((i) => i.labId !== String(W.A.lab._id)).length, hasA: items.some((i) => i.firstName === `Selfreg${n}`) });
    }
    return { pass: res.every((x) => x.status === 200 && x.foreign === 0 && x.hasA), actual: res.map((x) => `${x.u.replace('/api/self-registration', '')}=${x.status} items=${x.n} foreign=${x.foreign}`).join(' | ') };
  });

  await T('B-S-08', 'anonymous and SuperAdmin cannot read submissions (PHI)', async () => {
    const a = await api('GET', '/api/self-registration/recent');
    const b = await api('GET', `/api/self-registration/by-code/${W.A.lab.labCode}/recent`);
    const s = await api('GET', '/api/self-registration/recent', { token: W.superToken });
    return { pass: a.status === 401 && b.status === 401 && s.status === 403, actual: `anon=${a.status},${b.status} superadmin=${s.status}:${s.data.code}` };
  });

  await T('B-S-09', 'staff can update status of own lab submission; Lab B cannot update Lab A submission', async () => {
    const own = await api('PATCH', `/api/self-registration/${idA}/status`, { token: W.A.token, body: { status: 'contacted' } });
    const cross = await api('PATCH', `/api/self-registration/${idA}/status`, { token: W.B.token, body: { status: 'dismissed' } });
    const doc = await d.collection('selfregistrations').findOne({ publicId: idA });
    return { pass: own.status === 200 && cross.status === 404 && doc.status === 'contacted', actual: `own=${own.status} crossLab=${cross.status} final=${doc.status}` };
  });

  await T('B-S-10', 'rate limiting: >20 submissions/hour from one IP => 429', async () => {
    let last; const statuses = [];
    for (let i = 0; i < 24; i++) {
      last = await api('POST', `/api/self-registration/by-code/${W.A.lab.labCode}`, { body: valid({ firstName: `Rate${i}x${n}`, phone: '93' + String(10000000 + i) }) });
      statuses.push(last.status);
    }
    return { pass: statuses.includes(429) && last.status === 429, actual: `statuses=${statuses.join(',')}` };
  });

  await T('B-S-11', 'legacy Git-tracked file back-end/database/self-registrations.json is neither written nor modified (existing records preserved)', async () => {
    const after = sha();
    return { pass: after === fileBefore, actual: `sha256 before=${fileBefore.slice(0, 16)} after=${after.slice(0, 16)} unchanged=${after === fileBefore}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
