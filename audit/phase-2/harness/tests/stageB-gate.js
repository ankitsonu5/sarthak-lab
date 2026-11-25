// Stage B — global authentication gate sweep over EVERY mounted endpoint (runtime inventory).
// Actors: anonymous, SuperAdmin, LabAdmin A, Technician A, and lab admins of pending / rejected /
// suspended / expired labs. Expected outcomes come from back-end/security/policy.js; actual HTTP
// responses are recorded per endpoint for API_AUTHORIZATION_MATRIX.csv.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-gate.js
const path = require('path');
const fs = require('fs');
const { ROOT, EVID, api, suite, closeDb, ObjectId } = require('../lib');
const { world } = require('../fixtures');
const { stateWorld } = require('../fixtures-states');
const P = require(path.join(ROOT, 'back-end/security/policy'));

const inv = JSON.parse(fs.readFileSync(path.join(EVID, 'endpoint-inventory.json'), 'utf8'));
const S = suite('stageB-gate');
const fill = (p) => p.replace(/:(\w+)/g, (m, name) => (/id$/i.test(name) ? new ObjectId().toHexString() : (/code/i.test(name) ? 'ZZNOLAB9' : '999999')));
const classify = (method, p) => {
  if (P.matchList(P.DISABLED, method, p)) return 'DISABLED';
  if (P.matchList(P.PUBLIC, method, p)) return 'PUBLIC';
  return 'PROTECTED';
};

(async () => {
  const W = await world();
  const SW = await stateWorld();
  const matrix = {};
  const key = (e) => `${e.method} ${e.path}`;
  for (const e of inv.endpoints) matrix[key(e)] = { ...e, concrete: fill(e.path), access: classify(e.method, fill(e.path)), results: {} };
  const rows = Object.values(matrix);
  const call = async (r, actor, token) => {
    const res = await api(r.method, r.concrete, { token, body: r.method === 'GET' || r.method === 'DELETE' ? undefined : {} });
    r.results[actor] = res.status + (res.data && res.data.code ? ':' + res.data.code : '');
    return res;
  };

  // 1) anonymous: every endpoint
  const anonBad = [];
  for (const r of rows) {
    const res = await call(r, 'anon');
    const ok = r.access === 'DISABLED' ? res.status === 410 : r.access === 'PUBLIC' ? res.status !== 401 && res.status < 500 : res.status === 401;
    if (!ok) anonBad.push(`${key(r)}=${res.status}`);
  }
  await S.t('B-G-01', { title: `anonymous: all ${rows.length} endpoints — protected => 401, disabled => 410, public reachable` }, async () => ({
    pass: anonBad.length === 0,
    actual: `protected=${rows.filter((r) => r.access === 'PROTECTED').length} public=${rows.filter((r) => r.access === 'PUBLIC').length} disabled=${rows.filter((r) => r.access === 'DISABLED').length} violations=${anonBad.length} ${anonBad.slice(0, 8).join(' ')}`,
  }));

  // 2) public endpoints must not expose private data
  await S.t('B-G-02', { title: 'public endpoints return no patient/lab private data to anonymous callers' }, async () => {
    const leaks = [];
    for (const r of rows.filter((x) => x.access === 'PUBLIC')) {
      const res = await api(r.method, r.concrete, { body: r.method === 'GET' ? undefined : {} });
      const s = JSON.stringify(res.data || '');
      if (/"(patientId|phone|aadhar|passwordResetToken|password|receiptNumber|patientData)"/i.test(s)) leaks.push(key(r));
    }
    return { pass: leaks.length === 0, actual: `public endpoints checked=${rows.filter((x) => x.access === 'PUBLIC').length} leaks=[${leaks}]` };
  });

  // 3) SuperAdmin: denied everywhere outside platform areas (all methods; blocked at the gate so safe)
  const saBad = [];
  for (const r of rows.filter((x) => x.access === 'PROTECTED')) {
    const allowed = P.PLATFORM_ALLOWED_FOR_SUPERADMIN.some((re) => re.test(r.concrete));
    if (allowed && r.method !== 'GET') { r.results.superadmin = 'not-swept(write in platform area; targeted tests)'; continue; }
    const res = await call(r, 'superadmin', W.superToken);
    const ok = allowed ? res.status !== 401 && !(res.data && res.data.code === 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED') && res.status < 500
      : res.status === 403 && res.data.code === 'PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED';
    if (!ok) saBad.push(`${key(r)}=${r.results.superadmin}`);
  }
  await S.t('B-G-03', { title: 'SuperAdmin: every lab operational/clinical endpoint denied; platform GETs work' }, async () => ({
    pass: saBad.length === 0, actual: `violations=${saBad.length} ${saBad.slice(0, 10).join(' ')}`,
  }));

  // 4) LabAdmin A: GET sweep — reachable (not 401/403 except module-gated), no 5xx
  const laErr = []; const la5xx = [];
  for (const r of rows.filter((x) => x.access === 'PROTECTED' && x.method === 'GET')) {
    const res = await call(r, 'labadminA', W.A.token);
    const modRule = P.MODULE_RULES.find((m) => P.methodMatches(m.method, 'GET') && m.path.test(r.concrete));
    const expectModuleBlock = modRule && !P.DEFAULT_MODULES.includes(modRule.module);
    if (expectModuleBlock ? !(res.status === 403 && res.data.code === 'MODULE_DISABLED') : (res.status === 401 || (res.status === 403 && res.data && res.data.code))) laErr.push(`${key(r)}=${r.results.labadminA}`);
    if (res.status >= 500) la5xx.push(`${key(r)}=${res.status}`);
  }
  await S.t('B-G-04', { title: 'LabAdmin (approved lab): all GET endpoints reachable per policy (module-gated hospital endpoints => 403 MODULE_DISABLED)' }, async () => ({
    pass: laErr.length === 0, actual: `violations=${laErr.length} ${laErr.slice(0, 10).join(' ')}`,
  }));
  // Pre-existing defects present at tag phase2-baseline (not caused by Stage B), tracked separately:
  const KNOWN_PREEXISTING = { 'GET /api/category-heads/category/:categoryType': 'NEW-001 CategoryHead.findByCategory is not defined (baseline defect; endpoint unused by UI)' };
  const new5xx = la5xx.filter((x) => !KNOWN_PREEXISTING[x.split('=')[0]]);
  const known5xx = la5xx.filter((x) => KNOWN_PREEXISTING[x.split('=')[0]]);
  await S.t('B-G-05', { title: 'LabAdmin GET sweep with random ids/params: no new 5xx server errors (pre-existing defects reported separately)' }, async () => ({
    pass: new5xx.length === 0, actual: `new 5xx=${new5xx.length} ${new5xx.slice(0, 12).join(' ')} | pre-existing (tracked): ${known5xx.map((x) => KNOWN_PREEXISTING[x.split('=')[0]]).join('; ') || 'none'}`,
  }));

  // 5) Technician A: admin-only writes forbidden (role rules), audit logs forbidden
  const techBad = [];
  for (const r of rows.filter((x) => x.access === 'PROTECTED')) {
    const rule = P.ROLE_RULES.find((x) => P.methodMatches(x.method, r.method) && x.path.test(r.concrete));
    const isMixed = P.MIXED.some((re) => re.test(r.concrete));
    if (!rule || !rule.roles || rule.roles.includes('Technician') || isMixed) continue;
    const res = await call(r, 'technicianA', W.staff.techA);
    if (!(res.status === 403 && (res.data.code === 'ROLE_FORBIDDEN' || res.data.code === 'MODULE_DISABLED'))) techBad.push(`${key(r)}=${r.results.technicianA}`);
  }
  await S.t('B-G-06', { title: 'Technician: admin-only operations (master data writes, deletes of patients/invoices/reports, counters, audit logs) => 403' }, async () => ({
    pass: techBad.length === 0, actual: `checked=${rows.filter((r) => r.results.technicianA).length} violations=${techBad.length} ${techBad.slice(0, 10).join(' ')}`,
  }));

  // 6) blocked lab states: every protected endpoint (all methods) denied except status-exempt
  for (const [k, actor, codeExp] of [['C', 'pendingC', 'LAB_NOT_APPROVED'], ['D', 'rejectedD', 'LAB_REJECTED'], ['E', 'suspendedE', 'LAB_SUSPENDED']]) {
    const bad = []; let exempt = 0;
    for (const r of rows.filter((x) => x.access === 'PROTECTED')) {
      const isExempt = P.matchList(P.STATUS_EXEMPT, r.method, r.concrete);
      const res = await call(r, actor, SW[k].token);
      if (isExempt) { exempt++; if (res.status === 403 && res.data.code === codeExp) bad.push(`${key(r)}(exempt)=${r.results[actor]}`); continue; }
      if (!(res.status === 403 && res.data.code === codeExp)) bad.push(`${key(r)}=${r.results[actor]}`);
    }
    await S.t(`B-G-07-${k}`, { title: `${SW[k].lab.approvalStatus} lab: all protected endpoints => 403 ${codeExp} (account/status endpoints exempt)` }, async () => ({
      pass: bad.length === 0, actual: `exempt reachable=${exempt} violations=${bad.length} ${bad.slice(0, 8).join(' ')}`,
    }));
  }

  // 7) expired subscription: denied except status-exempt + renewal (payments, plans)
  {
    const bad = []; let exempt = 0;
    for (const r of rows.filter((x) => x.access === 'PROTECTED')) {
      const isExempt = P.matchList(P.STATUS_EXEMPT, r.method, r.concrete) || P.matchList(P.SUBSCRIPTION_EXEMPT, r.method, r.concrete);
      const res = await call(r, 'expiredF', SW.F.token);
      if (isExempt) { exempt++; if (res.status === 403 && res.data.code === 'SUBSCRIPTION_INACTIVE') bad.push(`${key(r)}(exempt)`); continue; }
      if (!(res.status === 403 && res.data.code === 'SUBSCRIPTION_INACTIVE')) bad.push(`${key(r)}=${r.results.expiredF}`);
    }
    await S.t('B-G-08', { title: 'expired subscription: protected endpoints => 403 SUBSCRIPTION_INACTIVE; renewal + account endpoints reachable' }, async () => ({
      pass: bad.length === 0, actual: `exempt reachable=${exempt} violations=${bad.length} ${bad.slice(0, 8).join(' ')}`,
    }));
  }

  fs.writeFileSync(path.join(EVID, 'B-gate-matrix.json'), JSON.stringify(rows, null, 1));
  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
