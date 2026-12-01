// Stage C — clinical safety and report integrity (BUG-012, 013, 023, 038, 043).
// All reference ranges below are SYNTHETIC test values (parameter names prefixed SYNTH-), not clinical rules.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageC-clinical.js
const path = require('path');
const { api, rdb, db, suite, closeDb, ObjectId, ROOT, issueTestToken, login } = require('../lib');
const { world } = require('../fixtures');
const RR = require(path.join(ROOT, 'services', 'referenceRanges.js'));

const S = suite('stageC-clinical');
const T = (id, title, fn) => S.t(id, { title, area: 'stage-c-clinical' }, fn);

const NV = (o) => ({ type: 'Numeric range', gender: 'Any', minAge: '', maxAge: '', lowerValue: '', upperValue: '', ...o });

(async () => {
  const W = await world();
  const tag = 'P2C' + Date.now().toString().slice(-6);
  const r = await rdb();
  const d = await db();

  // ---------------- unit: range selection / evaluation (pure functions) ----------------
  await T('C-U-01', 'range selection: sex-specific band applies only to that sex; "Any" used otherwise; narrowest age band wins', async () => {
    const nvs = [NV({ gender: 'Male', minAge: '18 Years', maxAge: '100 Years', lowerValue: '10', upperValue: '20' }),
      NV({ gender: 'Female', minAge: '18 Years', maxAge: '60 Years', lowerValue: '12', upperValue: '22' }),
      NV({ gender: 'Any', minAge: '0 Years', maxAge: '17 Years', lowerValue: '5', upperValue: '15' })];
    const m = RR.selectNormalValue(nvs, { age: 30, ageIn: 'Years', gender: 'Male' });
    const f = RR.selectNormalValue(nvs, { age: 30, ageIn: 'Years', gender: 'Female' });
    const c = RR.selectNormalValue(nvs, { age: 10, ageIn: 'Years', gender: 'Male' });
    const old = RR.selectNormalValue(nvs, { age: 70, ageIn: 'Years', gender: 'Female' }); // no band for a 70y female
    const ok = m.nv.lowerValue === '10' && f.nv.lowerValue === '12' && c.nv.lowerValue === '5' && old.nv === null && old.reason === 'no_matching_range';
    return { pass: ok, actual: `male30=${m.nv?.lowerValue} female30=${f.nv?.lowerValue} child10=${c.nv?.lowerValue} female70=${old.nv ? old.nv.lowerValue : 'none:' + old.reason}` };
  });
  await T('C-U-02', 'no fallback: unknown age with only age-banded ranges => not evaluated; ambiguous overlapping config => not evaluated', async () => {
    const banded = [NV({ minAge: '18 Years', maxAge: '100 Years', lowerValue: '1', upperValue: '2' })];
    const noAge = RR.evaluate('5', { normalValues: banded }, { age: '', gender: 'Male' });
    const amb = RR.evaluate('5', { normalValues: [NV({ lowerValue: '1', upperValue: '2' }), NV({ lowerValue: '3', upperValue: '9' })] }, { age: 30, gender: 'Male' });
    const none = RR.evaluate('5', { normalValues: [] }, { age: 30, gender: 'Male' });
    return { pass: noAge.flag === 'not_evaluated' && noAge.normalRange === '' && amb.flag === 'not_evaluated' && none.flag === 'not_evaluated' && none.normalRange === '',
      actual: `noAge=${noAge.flag}/${noAge.rangeSource} ambiguous=${amb.flag}/${amb.rangeSource} noRange=${none.flag}/${none.rangeSource}` };
  });
  await T('C-U-03', 'flags: inclusive numeric bounds, open bounds, text, paragraph, blank, non-numeric; no "critical" invented', async () => {
    const p = { age: 30, ageIn: 'Years', gender: 'Female' };
    const n = { normalValues: [NV({ lowerValue: '10', upperValue: '20' })] };
    const cases = {
      lowEdge: RR.evaluate('10', n, p).flag, below: RR.evaluate('9.9', n, p).flag, above: RR.evaluate('20.1', n, p).flag,
      far: RR.evaluate('500', n, p).flag, nonNum: RR.evaluate('hemolysed', n, p).flag, blank: RR.evaluate('', n, p).flag,
      upperOnly: RR.evaluate('250', { normalValues: [NV({ upperValue: '200' })] }, p).flag,
      textOk: RR.evaluate('negative', { normalValues: [{ type: 'Text', gender: 'Any', textValue: 'Negative' }] }, p).flag,
      textBad: RR.evaluate('Positive', { normalValues: [{ type: 'Text', gender: 'Any', textValue: 'Negative' }] }, p).flag,
      para: RR.evaluate('Some description', { inputType: 'Paragraph', normalValues: [{ type: 'Text', gender: 'Any', textValue: 'Normal' }] }, p).flag,
      months: RR.selectNormalValue([NV({ minAge: '1 Months', maxAge: '12 Months', lowerValue: '7' })], { age: 6, ageIn: 'Months', gender: 'Male' }).nv?.lowerValue,
    };
    const exp = { lowEdge: 'normal', below: 'low', above: 'high', far: 'high', nonNum: 'not_evaluated', blank: 'pending', upperOnly: 'high', textOk: 'normal', textBad: 'abnormal', para: 'not_evaluated', months: '7' };
    const bad = Object.keys(exp).filter((k) => cases[k] !== exp[k]);
    return { pass: bad.length === 0, actual: JSON.stringify(cases) + (bad.length ? ' MISMATCH ' + bad.join(',') : '') };
  });

  // ---------------- seed: configured test (synthetic ranges) ----------------
  const tokA = W.A.token;
  const cat = (await api('POST', '/api/pathology-master/categories', { token: tokA, body: { name: `CCAT${tag}` } })).data;
  const catId = (cat.category || cat.data || cat)._id;
  const ch = (await api('POST', '/api/category-heads', { token: tokA, body: { categoryName: `CCH${tag}` } })).data;
  const sh = (await api('POST', '/api/service-heads', { token: tokA, body: { category: (ch.categoryHead || ch.data || ch)._id, testName: `CSVC${tag}`, price: 120 } })).data;
  const tdRes = await api('POST', '/api/pathology-master/test-definitions', { token: tokA, body: {
    name: `CTEST${tag}`, shortName: (sh.serviceHead || sh.data || sh)._id, category: catId, testType: 'multiple', price: 120,
    parameters: [
      { order: 1, name: 'SYNTH-NUM', inputType: 'Numeric', normalValues: [
        NV({ gender: 'Male', minAge: '18 Years', maxAge: '100 Years', lowerValue: '10', upperValue: '20' }),
        NV({ gender: 'Female', minAge: '18 Years', maxAge: '100 Years', lowerValue: '12', upperValue: '22' }),
        NV({ gender: 'Any', minAge: '0 Years', maxAge: '17 Years', lowerValue: '5', upperValue: '15' })] },
      { order: 2, name: 'SYNTH-TXT', inputType: 'Single Line', normalValues: [{ type: 'Text', gender: 'Any', textValue: 'Negative' }] },
      { order: 3, name: 'SYNTH-NORANGE', inputType: 'Numeric', normalValues: [] },
      { order: 4, name: 'SYNTH-PARA', inputType: 'Paragraph', normalValues: [{ type: 'Text', gender: 'Any', textValue: 'Normal' }] },
    ] } });
  const td = tdRes.data.testDefinition || tdRes.data.data || tdRes.data;
  const pid = (n) => String(((td && td.parameters) || []).find((p) => p.name === n)?._id || '');

  const mkReport = async (token, receiptNo, patient, values, extra = {}) => api('POST', '/api/pathology-reports', { token, body: {
    receiptNo, patientData: patient,
    testResults: [{ testName: `CTEST${tag}`, parameters: Object.entries(values).map(([name, result]) => ({ name, parameterId: pid(name), result,
      status: 'normal', normalRange: '13 - 17' /* client-supplied fabricated range: must be ignored */ })) }],
    ...extra } });
  const getRpt = (receiptNo) => r.collection('reports').findOne({ labId: W.A.lab._id, receiptNo });
  const param = (doc, n) => (doc?.testResults?.[0]?.parameters || []).find((p) => p.name === n) || {};

  await T('C-S-01', 'seed: synthetic test definition with configured ranges created in lab A', async () => ({ pass: tdRes.status === 201 || (tdRes.status === 200 && !!td._id), actual: `status=${tdRes.status} params=${(td.parameters || []).length}` }));

  // ---------------- server-authoritative fields ----------------
  const RC1 = `C1${tag}`;
  await T('C-R-01', 'report create ignores client status/author/flags/ranges: Pending Verification, author = signed-in user, flags from configuration only (BUG-012/013/023/038)', async () => {
    const res = await mkReport(W.staff.techA, RC1, { firstName: 'Synth', lastName: 'Female', age: 30, ageIn: 'Years', gender: 'Female' },
      { 'SYNTH-NUM': '11', 'SYNTH-TXT': 'Positive', 'SYNTH-NORANGE': '7', 'SYNTH-PARA': 'text' },
      { reportStatus: 'Verified', createdBy: 'Current User', verifiedBy: { name: 'Forged' }, invoiceRef: '000000000000000000000000' });
    const doc = await getRpt(RC1);
    const n = param(doc, 'SYNTH-NUM'); const t = param(doc, 'SYNTH-TXT'); const nr = param(doc, 'SYNTH-NORANGE'); const pa = param(doc, 'SYNTH-PARA');
    const ok = res.status === 201 && doc.reportStatus === 'Pending Verification' && doc.createdBy !== 'Current User' && /Technician/i.test(doc.createdBy || '')
      && !doc.verifiedBy && doc.invoiceRef === '' && n.status === 'low' && n.normalRange === '12 - 22' && t.status === 'abnormal'
      && nr.status === 'not_evaluated' && nr.normalRange === '' && pa.status === 'not_evaluated';
    return { pass: ok, actual: `status=${res.status} reportStatus=${doc?.reportStatus} createdBy=${doc?.createdBy} verifiedBy=${JSON.stringify(doc?.verifiedBy)} invoiceRef='${doc?.invoiceRef}' NUM=${n.status}[${n.normalRange}] TXT=${t.status} NORANGE=${nr.status}[${nr.normalRange}] PARA=${pa.status}` };
  });
  await T('C-R-02', 'same value, male patient => male range applies (normal); child => paediatric band; age unknown => not evaluated, no range printed', async () => {
    await mkReport(W.staff.techA, `C2M${tag}`, { firstName: 'Synth', lastName: 'Male', age: 30, ageIn: 'Years', gender: 'Male' }, { 'SYNTH-NUM': '11' });
    await mkReport(W.staff.techA, `C2C${tag}`, { firstName: 'Synth', lastName: 'Child', age: 10, ageIn: 'Years', gender: 'Female' }, { 'SYNTH-NUM': '16' });
    await mkReport(W.staff.techA, `C2U${tag}`, { firstName: 'Synth', lastName: 'Noage', age: '', gender: 'Female' }, { 'SYNTH-NUM': '16' });
    const m = param(await getRpt(`C2M${tag}`), 'SYNTH-NUM'); const c = param(await getRpt(`C2C${tag}`), 'SYNTH-NUM'); const u = param(await getRpt(`C2U${tag}`), 'SYNTH-NUM');
    return { pass: m.status === 'normal' && m.normalRange === '10 - 20' && c.status === 'high' && c.normalRange === '5 - 15' && u.status === 'not_evaluated' && u.normalRange === '',
      actual: `male=${m.status}[${m.normalRange}] child=${c.status}[${c.normalRange}] noAge=${u.status}[${u.normalRange}] (${u.rangeSource})` };
  });
  await T('C-R-03', 'a test not configured in Test Master never gets a range or a flag (no hardcoded CBC/lipid fallback)', async () => {
    const res = await api('POST', '/api/pathology-reports', { token: W.staff.techA, body: { receiptNo: `C3${tag}`, patientData: { firstName: 'Synth', age: 40, gender: 'Male' },
      testResults: [{ testName: 'CBC', parameters: [{ name: 'HAEMOGLOBIN', result: '9', normalRange: '13.5-18.0', status: 'normal' }] }] } });
    const p = param(await getRpt(`C3${tag}`), 'HAEMOGLOBIN');
    return { pass: res.status === 201 && p.status === 'not_evaluated' && p.normalRange === '' && p.rangeSource === 'unlinked', actual: `status=${res.status} flag=${p.status} range='${p.normalRange}' source=${p.rangeSource}` };
  });

  // ---------------- verification permissions ----------------
  const doc1 = await getRpt(RC1);
  const vid = String(doc1?._id);
  await T('C-V-01', 'Technician, Receptionist, Pathology (built-in) and SuperAdmin cannot verify (403)', async () => {
    const t = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: W.staff.techA, body: {} });
    const rc = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: W.staff.recA, body: {} });
    const pa = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: W.staff.pathA, body: {} });
    const su = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: W.superToken, body: {} });
    const still = await getRpt(RC1);
    return { pass: [t, rc, pa, su].every((x) => x.status === 403) && still.reportStatus === 'Pending Verification',
      actual: `tech=${t.status} recep=${rc.status} pathology=${pa.status} superadmin=${su.status} status=${still.reportStatus}` };
  });
  await T('C-V-02', 'other lab cannot verify (404, tenant isolation)', async () => {
    const b = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: W.B.token, body: {} });
    return { pass: b.status === 404 && (await getRpt(RC1)).reportStatus === 'Pending Verification', actual: `labB admin=${b.status}` };
  });
  await T('C-V-03', 'LabAdmin verifies: status Verified, verifier = signed-in user, timestamp, history + audit (VERIFY)', async () => {
    const v = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: tokA, body: { comment: 'synthetic review' } });
    const doc = await getRpt(RC1);
    const audit = await d.collection('auditlogs').findOne({ labId: W.A.lab._id, entityType: 'PathologyReport', entityId: doc.reportId, action: 'VERIFY' });
    const ok = v.status === 200 && doc.reportStatus === 'Verified' && doc.verifiedBy && /Admin/i.test(doc.verifiedBy.name) && doc.verifiedAt
      && (doc.verificationHistory || []).some((h) => h.action === 'VERIFIED') && !!audit;
    return { pass: ok, actual: `verify=${v.status} status=${doc.reportStatus} by=${doc.verifiedBy?.name}/${doc.verifiedBy?.role} at=${!!doc.verifiedAt} history=${(doc.verificationHistory || []).length} audit=${!!audit}` };
  });
  await T('C-V-04', 'verifying twice => 409; report with no entered results => 422', async () => {
    const again = await api('POST', `/api/pathology-reports/${vid}/verify`, { token: tokA, body: {} });
    await api('POST', '/api/pathology-reports', { token: W.staff.techA, body: { receiptNo: `C4${tag}`, patientData: { firstName: 'Synth', age: 30, gender: 'Male' },
      testResults: [{ testName: `CTEST${tag}`, parameters: [{ name: 'SYNTH-NUM', parameterId: pid('SYNTH-NUM'), result: '' }] }] } });
    const empty = await getRpt(`C4${tag}`);
    const e = await api('POST', `/api/pathology-reports/${empty._id}/verify`, { token: tokA, body: {} });
    return { pass: again.status === 409 && e.status === 422, actual: `again=${again.status}:${again.data.code} empty=${e.status}:${e.data.code}` };
  });

  // ---------------- amendments ----------------
  await T('C-A-01', 'editing a verified report without clinical change keeps it Verified; client cannot set status/verifier via PUT', async () => {
    const before = await getRpt(RC1);
    const up = await api('PUT', `/api/pathology-reports/${vid}`, { token: W.staff.techA, body: { doctor: 'Synthetic Ref', reportStatus: 'Pending Verification', verifiedBy: { name: 'Forged' }, createdBy: 'Forged' } });
    const after = await getRpt(RC1);
    return { pass: up.status === 200 && after.reportStatus === 'Verified' && after.verifiedBy.name === before.verifiedBy.name && after.createdBy === before.createdBy,
      actual: `put=${up.status} status=${after.reportStatus} verifier=${after.verifiedBy?.name} createdBy=${after.createdBy}` };
  });
  await T('C-A-02', 'changing a result on a verified report re-opens it for verification; previous verification kept; AMEND audit; flags recomputed', async () => {
    const before = await getRpt(RC1);
    const tr = JSON.parse(JSON.stringify(before.testResults));
    tr[0].parameters.find((p) => p.name === 'SYNTH-NUM').result = '25';
    const up = await api('PUT', `/api/pathology-reports/${vid}`, { token: W.staff.techA, body: { testResults: tr, patientData: before.patientData } });
    const after = await getRpt(RC1);
    const n = param(after, 'SYNTH-NUM');
    const audit = await d.collection('auditlogs').findOne({ labId: W.A.lab._id, entityType: 'PathologyReport', entityId: after.reportId, action: 'AMEND' });
    const hist = (after.verificationHistory || []).find((h) => h.action === 'REOPENED_BY_EDIT');
    const ok = up.status === 200 && up.data.reopened === true && after.reportStatus === 'Pending Verification' && !after.verifiedBy
      && hist && hist.previous && hist.previous.verifiedBy && n.status === 'high' && !!audit;
    return { pass: ok, actual: `put=${up.status} reopened=${up.data.reopened} status=${after.reportStatus} verifiedBy=${JSON.stringify(after.verifiedBy)} prevKept=${!!hist?.previous?.verifiedBy} NUM=25=>${n.status} audit=${!!audit}` };
  });
  await T('C-A-03', 'changing the patient sex on a verified report re-opens it and re-derives the range', async () => {
    await api('POST', `/api/pathology-reports/${vid}/verify`, { token: tokA, body: {} });
    const before = await getRpt(RC1);
    const up = await api('PUT', `/api/pathology-reports/${vid}`, { token: tokA, body: { patientData: { ...before.patientData, gender: 'Male' }, testResults: before.testResults } });
    const after = await getRpt(RC1);
    const n = param(after, 'SYNTH-NUM');
    return { pass: up.status === 200 && after.reportStatus === 'Pending Verification' && n.normalRange === '10 - 20', actual: `put=${up.status} status=${after.reportStatus} range=${n.normalRange} flag=${n.status}` };
  });

  // ---------------- custom roles / grants ----------------
  async function customUser(suffix, routes) {
    const email = `cv-${suffix}-${tag}@p2.test`.toLowerCase();
    const inv = await api('POST', '/api/auth/invite-user', { token: tokA, body: { email, role: `SynthVerifier${suffix}${tag}`, firstName: 'Custom', lastName: suffix, phone: '96' + String(Date.now()).slice(-8) } });
    const raw = await issueTestToken(email, 'invite', 3600 * 1000);
    await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: 'Custom-Verifier-Pass!1' } });
    const u = await d.collection('users').findOne({ email });
    if (routes) await api('PATCH', `/api/auth/users/${u._id}/routes`, { token: tokA, body: { allowedRoutes: routes } });
    return { tok: await login(email, 'Custom-Verifier-Pass!1'), inv: inv.status };
  }
  await T('C-G-01', 'custom role with only the result-entry grant can enter results but cannot verify; with the "Report verification" grant it can verify', async () => {
    const entry = await customUser('E', ['/pathology-module/test-report']);
    const ver = await customUser('V', ['/pathology-module/report-verification']);
    const create = await mkReport(entry.tok, `C5${tag}`, { firstName: 'Synth', age: 30, ageIn: 'Years', gender: 'Male' }, { 'SYNTH-NUM': '15' });
    const doc = await getRpt(`C5${tag}`);
    const denied = await api('POST', `/api/pathology-reports/${doc._id}/verify`, { token: entry.tok, body: {} });
    const allowed = await api('POST', `/api/pathology-reports/${doc._id}/verify`, { token: ver.tok, body: {} });
    return { pass: create.status === 201 && denied.status === 403 && allowed.status === 200, actual: `entry create=${create.status} entry verify=${denied.status} verifier verify=${allowed.status}` };
  });
  await T('C-G-02', 'built-in "Pathologist" role can verify by default', async () => {
    const email = `pathologist-${tag}@p2.test`.toLowerCase();
    await api('POST', '/api/auth/invite-user', { token: tokA, body: { email, role: 'Pathologist', firstName: 'Synth', lastName: 'Pathologist', phone: '97' + String(Date.now()).slice(-8) } });
    const raw = await issueTestToken(email, 'invite', 3600 * 1000);
    await api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: 'Pathologist-Pass!1' } });
    const tok = await login(email, 'Pathologist-Pass!1');
    await mkReport(W.staff.techA, `C6${tag}`, { firstName: 'Synth', age: 30, ageIn: 'Years', gender: 'Male' }, { 'SYNTH-NUM': '15' });
    const doc = await getRpt(`C6${tag}`);
    const v = await api('POST', `/api/pathology-reports/${doc._id}/verify`, { token: tok, body: {} });
    const after = await getRpt(`C6${tag}`);
    return { pass: v.status === 200 && after.verifiedBy?.role === 'Pathologist', actual: `verify=${v.status} by=${after.verifiedBy?.name}/${after.verifiedBy?.role}` };
  });

  // ---------------- BUG-043 invoice linkage ----------------
  await T('C-L-01', 'invoiceRef is the invoice _id found by receipt, never the client value (BUG-043)', async () => {
    const inv = await api('POST', '/api/pathology-invoice/create', { token: tokA, body: { patient: { name: `Link${tag}`, age: 40, ageIn: 'Years', gender: 'Male' },
      tests: [{ name: `CTEST${tag}`, cost: 120, amount: 120, quantity: 1, netAmount: 120 }], payment: { totalAmount: 120, paymentStatus: 'PAID', paymentMethod: 'Cash' }, mode: 'OPD' } });
    const invoice = inv.data.invoice || inv.data.data || inv.data;
    const receipt = invoice.receiptNumber;
    const reg = await api('POST', '/api/pathology-registration/create', { token: tokA, body: { receiptNumber: receipt, patient: { name: `Link${tag}`, age: 40, gender: 'Male' }, tests: [{ name: `CTEST${tag}` }], registrationMode: 'OPD' } });
    const regDoc = reg.data.registration || reg.data.data || reg.data;
    await api('POST', '/api/pathology-reports', { token: tokA, body: { receiptNo: String(receipt), invoiceRef: String(regDoc._id), registrationRef: String(regDoc._id),
      patientData: { firstName: `Link${tag}`, age: 40, gender: 'Male' }, testResults: [{ testName: `CTEST${tag}`, parameters: [{ name: 'SYNTH-NUM', parameterId: pid('SYNTH-NUM'), result: '15' }] }] } });
    const doc = await getRpt(String(receipt));
    const invDoc = await d.collection('pathologyinvoices').findOne({ labId: W.A.lab._id, receiptNumber: receipt });
    return { pass: !!invDoc && doc && doc.invoiceRef === String(invDoc._id) && doc.invoiceRef !== String(regDoc._id),
      actual: `receipt=${receipt} invoiceRef=${doc?.invoiceRef} invoice._id=${invDoc?._id} registration._id=${regDoc?._id}` };
  });

  // ---------------- legacy ----------------
  await T('C-LG-01', 'legacy report ("Completed", flagged "normal" with no range) is listed as not verified and can be verified by LabAdmin', async () => {
    const ins = await r.collection('reports').insertOne({ labId: W.A.lab._id, reportType: 'pathology', reportId: `LEG${tag}`, receiptNo: `LEG${tag}`, reportStatus: 'Completed', createdBy: 'Current User',
      createdAt: new Date(), updatedAt: new Date(), patientData: { firstName: 'Legacy', fullName: 'Legacy Synth', age: 30, gender: 'Male' },
      testResults: [{ testName: 'LEGACY', parameters: [{ name: 'X', result: '5', status: 'normal', normalRange: '' }] }] });
    const list = await api('GET', `/api/pathology-reports?receipt=LEG${tag}&limit=5`, { token: tokA });
    const row = (list.data.data || list.data.reports || []).find((x) => x.receiptNo === `LEG${tag}`);
    const v = await api('POST', `/api/pathology-reports/${ins.insertedId}/verify`, { token: tokA, body: {} });
    const after = await r.collection('reports').findOne({ _id: ins.insertedId });
    const p = after.testResults[0].parameters[0];
    return { pass: row && row.reportStatus !== 'Verified' && v.status === 200 && p.status === 'not_evaluated',
      actual: `listedStatus=${row?.reportStatus} verify=${v.status} legacyFlag normal=>${p.status} range='${p.normalRange}'` };
  });

  // ---------------- tenant: aggregation sub-pipelines ----------------
  await T('C-T-01', 'raw aggregate $lookup/$unionWith/$facet are tenant-scoped (same receipt number in two labs never joins across labs); $graphLookup refused', async () => {
    const { wrapCollection } = require(path.join(ROOT, 'security', 'tenantCollection.js'));
    const { run } = require(path.join(ROOT, 'security', 'context.js'));
    const coll = d.collection('reports');
    const receipt = 990000 + Math.floor(Math.random() * 9999);
    await d.collection('pathologyinvoices').insertMany([
      { labId: W.A.lab._id, receiptNumber: receipt, patient: { name: 'OWN-LAB-A' }, mode: 'OPD' },
      { labId: W.B.lab._id, receiptNumber: receipt, patient: { name: 'FOREIGN-LAB-B' }, mode: 'IPD' }]);
    await coll.insertOne({ labId: W.A.lab._id, reportType: 'pathology', receiptNo: receipt, reportId: `LK${tag}` });
    const w = wrapCollection(coll, 'reports', ObjectId);
    const out = await run({ userId: 'x', role: 'LabAdmin', labId: String(W.A.lab._id), isSuperAdmin: false }, async () => {
      const a = await w.aggregate([{ $match: { reportId: `LK${tag}` } },
        { $lookup: { from: 'pathologyinvoices', let: { r: '$receiptNo' }, pipeline: [{ $match: { $expr: { $eq: ['$receiptNumber', '$$r'] } } }], as: 'inv' } },
        { $lookup: { from: 'pathologyinvoices', localField: 'receiptNo', foreignField: 'receiptNumber', as: 'inv2' } },
        { $facet: { u: [{ $unionWith: { coll: 'pathologyinvoices', pipeline: [{ $match: { receiptNumber: receipt } }] } }] } }]).toArray();
      let refused = false;
      try { await w.aggregate([{ $graphLookup: { from: 'reports', startWith: '$x', connectFromField: 'x', connectToField: 'y', as: 'g' } }]).toArray(); } catch (e) { refused = e.code === 'TENANT_PIPELINE_DENIED'; }
      return { a, refused };
    });
    const names = JSON.stringify(out.a);
    await d.collection('pathologyinvoices').deleteMany({ receiptNumber: receipt });
    await coll.deleteOne({ reportId: `LK${tag}` });
    return { pass: names.includes('OWN-LAB-A') && !names.includes('FOREIGN-LAB-B') && out.refused,
      actual: `ownJoined=${names.includes('OWN-LAB-A')} foreignJoined=${names.includes('FOREIGN-LAB-B')} graphLookupRefused=${out.refused}` };
  });

  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
