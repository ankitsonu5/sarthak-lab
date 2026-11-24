// Phase 2 test library. Runs only against the local disposable DB (enforced).
const path = require('path');
const fs = require('fs');
const ROOT = path.resolve(__dirname, '../../..');
const { MongoClient, ObjectId } = require(path.join(ROOT, 'node_modules', 'mongodb'));
const jwt = require(path.join(ROOT, 'node_modules', 'jsonwebtoken'));
const crypto = require('crypto');

const BASE = process.env.P2_BASE || 'http://localhost:3100';
const MONGO = 'mongodb://127.0.0.1:27018/?replicaSet=rs0&directConnection=true';
const DB_NAME = 'lab_p2_test';
const REPORTS_DB = process.env.REPORTS_DB_NAME || 'lab_p2_reports';
const EVID = path.join(ROOT, 'audit', 'phase-2', 'evidence');
fs.mkdirSync(EVID, { recursive: true });

let _client;
async function db() {
  if (!_client) _client = await MongoClient.connect(MONGO);
  return _client.db(DB_NAME);
}
async function rdb() { await db(); return _client.db(REPORTS_DB); }
async function closeDb() { if (_client) await _client.close(); _client = null; }

async function api(method, p, { token, body, headers = {} } = {}) {
  const h = { 'Content-Type': 'application/json', ...headers };
  if (token) h.Authorization = 'Bearer ' + token;
  const r = await fetch(BASE + p, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await r.text();
  let data; try { data = JSON.parse(text); } catch { data = text.slice(0, 300); }
  return { status: r.status, data, headers: r.headers };
}
const short = (d, n = 200) => { const s = typeof d === 'string' ? d : JSON.stringify(d); return (s || '').replace(/\s+/g, ' ').slice(0, n); };

async function login(email, password) {
  const r = await api('POST', '/api/auth/login', { body: { email, password } });
  return r.data && r.data.token ? r.data.token : null;
}

// Simulate the server's token issuance (digest in DB, raw kept by test) — used because email is disabled.
async function issueTestToken(email, purpose, ttlMs = 15 * 60 * 1000) {
  const raw = crypto.randomBytes(32).toString('hex');
  const digest = crypto.createHash('sha256').update(raw).digest('hex');
  await (await db()).collection('users').updateOne({ email }, { $set: { passwordResetToken: digest, passwordResetPurpose: purpose, passwordResetExpires: new Date(Date.now() + ttlMs) } });
  return raw;
}

function suite(name) {
  const results = [];
  async function t(id, meta, fn) {
    const base = { id, suite: name, ...meta };
    try {
      const r = await fn();
      const status = r.status || (r.pass ? 'PASS' : 'FAIL');
      results.push({ ...base, actual: r.actual, status, evidence: r.evidence || '' });
      console.log(`${status.padEnd(7)} ${id} ${meta.title} :: ${String(r.actual).slice(0, 220)}`);
    } catch (e) {
      results.push({ ...base, actual: 'Test error: ' + e.message, status: 'BLOCKED', evidence: String(e.stack).slice(0, 300) });
      console.log(`BLOCKED ${id} ${meta.title} :: ${e.message}`);
    }
  }
  function save() {
    const f = path.join(EVID, `results-${name}.json`);
    fs.writeFileSync(f, JSON.stringify({ suite: name, ranAt: new Date().toISOString(), results }, null, 2));
    const c = results.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
    console.log(`\n[${name}] ${results.length} tests`, c, '->', path.relative(ROOT, f));
    return c;
  }
  return { t, save, results };
}

module.exports = { BASE, ROOT, EVID, db, rdb, closeDb, api, short, login, issueTestToken, suite, jwt, ObjectId, crypto, DB_NAME, REPORTS_DB };
