// UPDATED_TEST_CASES.csv = Phase 1 TEST_CASES.csv (original columns untouched) + Phase 2 retest columns,
// followed by every Phase 2 test (Stage A + Stage B suites + browser regression) with its actual result.
const fs = require('fs');
const path = require('path');
const DIR = path.resolve(__dirname, '..');
const EVID = path.join(DIR, 'evidence');
const esc = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
function parseCsv(s) { const rows = []; let row = [], f = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; } else f += c; } if (f || row.length) { row.push(f); rows.push(row); } return rows; }

const suites = ['stageA', 'stageB-plugin', 'stageB-gate', 'stageB-tenant', 'stageB-misc', 'stageB-lifecycle', 'stageB-selfreg', 'stageB-migration'];
const results = {};
for (const s of suites) { const r = JSON.parse(fs.readFileSync(path.join(EVID, `results-${s}.json`), 'utf8')); for (const x of r.results) results[x.id] = { ...x, suite: s, ranAt: r.ranAt }; }

// Phase 1 cases re-tested by Phase 2 tests (Stage A + B). Status is derived from the mapped Phase 2 results.
const MAP = {
  'TC-AUTH-012': ['A-02'], 'TC-AUTH-014': ['A-11'], 'TC-AUTH-016': ['A-03'], 'TC-AUTH-017': ['A-12'],
  'TC-LAB-001': ['B-L-01'], 'TC-LAB-006': ['B-L-06', 'B-L-09'], 'TC-LAB-008': ['B-L-06', 'B-L-07'],
  'TC-SUB-003': ['B-G-08', 'B-L-08'],
  'TC-PAT-007': ['B-G-01', 'B-T-06'], 'TC-PAT-008': ['B-G-01', 'B-T-06'], 'TC-PAT-009': ['B-G-01'],
  'TC-MST-001': ['B-G-01'], 'TC-MST-002': ['B-G-01', 'B-G-06'], 'TC-RPT-001': ['B-G-01'], 'TC-RPT-002': ['B-G-01'],
  'TC-SELF-002': ['B-S-08'], 'TC-SELF-003': ['B-S-01', 'B-S-11'], 'TC-INVT-002': ['B-T-04', 'B-T-06', 'B-T-08'],
  'TC-DASH-001': ['B-G-01'], 'TC-DASH-002': ['B-T-05'],
  'TC-XT-001': ['B-T-03'], 'TC-XT-002': ['B-T-04'], 'TC-XT-003': ['B-T-03'], 'TC-XT-004': ['B-T-03'],
  'TC-FLOW-15': ['B-G-01', 'B-T-07'], 'TC-FLOW-17': ['B-T-05'],
};
const NOTE = {
  'TC-SUB-004': 'Stage D (fake payment) - not retested in Stage B', 'TC-SUB-005': 'Stage D', 'TC-LAB-009': 'Stage E (atomic lab registration)',
  'TC-PAT-003': 'Requires business decision (BUG-027)', 'TC-NT-011': 'Stage C', 'TC-NT-008': 'Requires clinical validation (BUG-039)',
  'TC-FLOW-18': 'Partially addressed: cash-receipt page still issues default-ensure calls on load; they are now tenant-scoped no-ops once defaults exist (BUG-040, Stage F)',
  'TC-FLOW-03': 'Stage F (BUG-026)', 'TC-FLOW-14': 'Print exercised in Stage B UI flow step 17c (see B-ui-flow.json); verification stamp is Stage C',
};

const p1 = parseCsv(fs.readFileSync(path.resolve(DIR, '..', 'phase-1', 'TEST_CASES.csv'), 'utf8')).filter((r) => r.length > 5);
const head = p1[0].concat(['Phase 2 retest status', 'Phase 2 test IDs', 'Phase 2 actual', 'Phase 2 note']);
const out = [head];
for (const r of p1.slice(1)) {
  const ids = MAP[r[0]];
  if (ids) {
    const rs = ids.map((i) => results[i]).filter(Boolean);
    const st = rs.length !== ids.length ? 'NOT TESTED' : rs.every((x) => x.status === 'PASS') ? 'PASS' : rs.some((x) => x.status === 'FAIL') ? 'FAIL' : 'PARTIAL';
    out.push(r.concat([st, ids.join(' '), rs.map((x) => `${x.id}: ${String(x.actual).slice(0, 160)}`).join(' | '), NOTE[r[0]] || '']));
  } else {
    out.push(r.concat(['NOT RETESTED IN STAGE B', '', '', NOTE[r[0]] || (r[7] === 'PASS' ? 'Phase 1 PASS; covered indirectly by Stage B regression where applicable' : '')]));
  }
}
// Phase 2 tests
const P2HEAD = ['id', 'module', 'title', 'type', 'steps', 'expected', 'actual', 'status', 'evidence', 'source'];
out.push([]); out.push(['# Phase 2 tests (Stage A + Stage B)']); out.push(P2HEAD);
for (const id of Object.keys(results)) {
  const x = results[id];
  out.push([x.id, x.area || x.suite, x.title, x.suite.startsWith('stageA') ? 'API (runtime)' : (x.suite === 'stageB-plugin' ? 'DB (runtime)' : 'API (runtime)'), `harness/tests/${x.suite}.js`, 'see title', String(x.actual).slice(0, 400), x.status, `evidence/results-${x.suite}.json (${x.ranAt})`, '']);
}
// Browser regression
const flow = fs.existsSync(path.join(EVID, 'B-ui-flow.json')) ? JSON.parse(fs.readFileSync(path.join(EVID, 'B-ui-flow.json'), 'utf8')) : [];
for (const f of flow) {
  out.push([`B-UI-FLOW-${f.step}`, 'Browser workflow', f.step, 'UI (runtime)', 'harness/ui/stageB-ui.js flow', 'step completes; data stored in own lab', JSON.stringify(f.info || '').slice(0, 300) + (f.apiFailures.length ? ' | api>=400: ' + f.apiFailures.join('; ').slice(0, 200) : ''), f.err ? 'FAIL' : 'PASS', f.screenshot, '']);
}
const crawl = fs.existsSync(path.join(EVID, 'B-ui-crawl.json')) ? JSON.parse(fs.readFileSync(path.join(EVID, 'B-ui-crawl.json'), 'utf8')) : [];
for (const c of crawl.filter((x) => x.url !== 'LOGIN')) {
  const unexpected = (c.apiFailures || []).filter((a) => !/PLATFORM_ADMIN_CLINICAL_ACCESS_DENIED/.test(a) || c.actor !== 'superadmin');
  const st = (c.pageErrors || []).length ? 'FAIL' : unexpected.length ? 'PARTIAL' : 'PASS';
  out.push([`B-UI-CRAWL-${c.actor}-${c.url}`, 'Browser crawl', `${c.actor} opens ${c.url}`, 'UI (runtime)', 'harness/ui/stageB-ui.js crawl', 'page loads or role guard redirects; no page errors; no unexpected API errors', `final=${c.finalUrl} api>=400=${(c.apiFailures || []).length} console=${(c.consoleErrors || []).length} pageErrors=${(c.pageErrors || []).length} ${(c.apiFailures || []).join('; ').slice(0, 160)}`, st, c.screenshot, '']);
}
fs.writeFileSync(path.join(DIR, 'UPDATED_TEST_CASES.csv'), out.map((r) => r.map(esc).join(',')).join('\n'));
const p2 = out.slice(p1.length + 3);
const tally = p2.reduce((a, r) => (a[r[7]] = (a[r[7]] || 0) + 1, a), {});
const retest = out.slice(1, p1.length).reduce((a, r) => (a[r[10]] = (a[r[10]] || 0) + 1, a), {});
console.log('phase1 rows', p1.length - 1, 'retest', retest, '| phase2 rows', p2.length, tally);
