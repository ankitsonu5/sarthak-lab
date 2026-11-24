// Builds IMPLEMENTATION_TRACKER.csv and UPDATED_BUG_TRACKER.csv from tracker.json + status.json.
// Original Phase 1 IDs are preserved; Phase 1 files are never modified.
const fs = require('fs');
const path = require('path');
const DIR = path.resolve(__dirname, '..');
const P1 = path.resolve(DIR, '..', 'phase-1', 'BUG_TRACKER.csv');
const items = JSON.parse(fs.readFileSync(path.join(__dirname, 'tracker.json'), 'utf8'));
const status = fs.existsSync(path.join(__dirname, 'status.json')) ? JSON.parse(fs.readFileSync(path.join(__dirname, 'status.json'), 'utf8')) : {};
const esc = v => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };

function parseCsv(s) { const rows = []; let row = [], f = '', q = false; for (let i = 0; i < s.length; i++) { const c = s[i]; if (q) { if (c === '"') { if (s[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; } else if (c === '"') q = true; else if (c === ',') { row.push(f); f = ''; } else if (c === '\n') { row.push(f.replace(/\r$/, '')); rows.push(row); row = []; f = ''; } else f += c; } if (f || row.length) { row.push(f); rows.push(row); } return rows; }

// 1) IMPLEMENTATION_TRACKER.csv
const cols = ['Issue ID', 'Phase 1 severity', 'Phase 2 severity', 'Title', 'Classification', 'Stage', 'Phase 2 scope', 'Phase 2 status', 'Verification', 'Evidence', 'Files changed', 'Notes'];
const rows = items.map(it => {
  const st = status[it.id] || {};
  return [it.id, it.sev, st.sev2 || it.sev, it.title, it.class, it.stage, it.scope, st.status || 'OPEN', st.verification || '', st.evidence || '', st.files || '', st.notes || ''];
});
fs.writeFileSync(path.join(DIR, 'IMPLEMENTATION_TRACKER.csv'), [cols.join(','), ...rows.map(r => r.map(esc).join(','))].join('\n'));

// 2) UPDATED_BUG_TRACKER.csv = Phase 1 rows + Phase 2 columns (original columns untouched)
const p1 = parseCsv(fs.readFileSync(P1, 'utf8')).filter(r => r.length > 1);
const head = p1[0].concat(['Phase 2 classification', 'Phase 2 severity', 'Phase 2 status', 'Phase 2 verification', 'Phase 2 evidence', 'Phase 2 notes']);
const out = [head];
for (const r of p1.slice(1)) {
  const it = items.find(x => x.id === r[0]) || {}; const st = status[r[0]] || {};
  out.push(r.concat([it.class || '', st.sev2 || it.sev || r[2], st.status || 'OPEN', st.verification || '', st.evidence || '', st.notes || '']));
}
// New Phase 2 discoveries (IDs continue the Phase 1 sequence)
for (const it of items.filter(x => !p1.some(r => r[0] === x.id))) {
  const st = status[it.id] || {};
  const blank = new Array(p1[0].length).fill('');
  blank[0] = it.id; blank[1] = it.module || ''; blank[2] = it.sev; blank[3] = 'PHASE2-NEW'; blank[4] = it.title;
  blank[5] = it.expected || ''; blank[6] = it.actual || ''; blank[9] = it.source || ''; blank[10] = it.scope; blank[11] = st.status || 'OPEN';
  out.push(blank.concat([it.class, st.sev2 || it.sev, st.status || 'OPEN', st.verification || '', st.evidence || '', st.notes || '']));
}
fs.writeFileSync(path.join(DIR, 'UPDATED_BUG_TRACKER.csv'), out.map(r => r.map(esc).join(',')).join('\n'));
const tally = rows.reduce((a, r) => (a[r[7]] = (a[r[7]] || 0) + 1, a), {});
console.log('items', items.length, 'status', tally);
