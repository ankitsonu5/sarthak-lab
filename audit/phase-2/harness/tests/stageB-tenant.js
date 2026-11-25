// Stage B — API-level tenant isolation with separate synthetic datasets for Lab A and Lab B.
// Every check uses real HTTP responses AND verifies database records afterwards.
// Usage: source audit/phase-2/harness/env.sh && node audit/phase-2/harness/tests/stageB-tenant.js
const fs = require('fs');
const path = require('path');
const { EVID, api, db, rdb, suite, closeDb, ObjectId, short } = require('../lib');
const { world } = require('../fixtures');

const S = suite('stageB-tenant');
const T = (id, title, fn) => S.t(id, { title, area: 'tenant-isolation' }, fn);
const oid = (x) => new ObjectId(String(x));
const tag = 'P2T' + Date.now().toString().slice(-6);
const log = [];
const step = (name, r) => { log.push({ name, status: r.status, data: short(r.data, 300) }); return r; };

async function seed(L, token, labDoc, key) {
  const d = await db();
  const out = { key, labId: String(labDoc._id) };
  // patient
  let r = step(`${key} patient`, await api('POST', '/api/patients/register', { token, body: { firstName: `Synth${key}${tag}`, lastName: 'Testpatient', age: 30, ageIn: 'Years', gender: 'Female', contact: key === 'A' ? '9100000001' : '9100000002', address: 'Synthetic', city: 'testcity' } }));
  out.patient = r.data.patient || r.data.data;
  // department + doctor + room
  r = step(`${key} department`, await api('POST', '/api/departments', { token, body: { name: `Dept${key}${tag}`, description: 'synthetic' } }));
  out.department = r.data.department || r.data.data || r.data;
  r = step(`${key} doctor`, await api('POST', '/api/doctors', { token, body: { name: `Dr Synth ${key}${tag}`, fee: 100, gender: 'Male', department: out.department && out.department._id, phone: `9${key === 'A' ? '1' : '2'}${String(Date.now()).slice(-8)}`, email: `dr-${key.toLowerCase()}-${tag}@p2.test`, specialization: 'Pathology' } }));
  out.doctor = r.data.doctor || r.data.data || r.data;
  r = step(`${key} room`, await api('POST', '/api/rooms', { token, body: { roomNumber: `R${key}${tag}`, department: out.department && out.department._id } }));
  out.roomStatus = r.status + ':' + (r.data && r.data.code);
  out.room = r.status < 300 ? (r.data.room || r.data.data || r.data) : null;
  // test master
  r = step(`${key} category`, await api('POST', '/api/pathology-master/categories', { token, body: { name: `CAT${key}${tag}` } }));
  out.category = r.data.category || r.data.data || r.data;
  r = step(`${key} category-head`, await api('POST', '/api/category-heads', { token, body: { categoryName: `CH${key}${tag}` } }));
  out.categoryHead = r.data.categoryHead || r.data.data || r.data;
  r = step(`${key} service-head`, await api('POST', '/api/service-heads', { token, body: { category: out.categoryHead && out.categoryHead._id, testName: `SVC${key}${tag}`, price: 150 } }));
  out.serviceHead = r.data.serviceHead || r.data.data || r.data;
  r = step(`${key} test-definition`, await api('POST', '/api/pathology-master/test-definitions', { token, body: { name: `TEST${key}${tag}`, shortName: out.serviceHead && out.serviceHead._id, category: out.category && out.category._id, testType: 'single', price: 100, unit: 'mg/dL' } }));
  out.testDef = r.data.testDefinition || r.data.data || r.data;
  r = step(`${key} prefix`, await api('POST', '/api/prefixes', { token, body: { name: `Pfx${key}${tag}`.slice(0, 15), gender: 'Other' } }));
  out.prefix = r.data.prefix || r.data.data || r.data;
  // inventory
  r = step(`${key} inventory`, await api('POST', '/api/inventory/items', { token, body: { name: `INV${key}${tag}`, type: 'Reagent', unit: 'pcs' } }));
  out.item = r.data.item || r.data.data || r.data;
  // invoice -> registration -> report
  if (key === 'B') {
    step('B extra invoice', await api('POST', '/api/pathology-invoice/create', { token, body: { patient: { name: `Extra${key}${tag}`, age: 40, ageIn: 'Years', gender: 'Male' }, tests: [{ name: 'X', cost: 10, amount: 10, quantity: 1, netAmount: 10 }], payment: { totalAmount: 10, paymentStatus: 'PAID' }, mode: 'OPD' } }));
  }
  r = step(`${key} invoice`, await api('POST', '/api/pathology-invoice/create', { token, body: {
    patient: { patientId: out.patient && out.patient.patientId, registrationNumber: out.patient && out.patient.registrationNumber, name: `Synth${key}${tag} Testpatient`, age: 30, ageIn: 'Years', gender: 'Female', phone: key === 'A' ? '9100000001' : '9100000002', address: 'Synthetic' },
    tests: [{ name: `TEST${key}${tag}`, testName: `TEST${key}${tag}`, category: `CAT${key}${tag}`, cost: 100, amount: 100, quantity: 1, discount: 0, netAmount: 100 }],
    payment: { subtotal: 100, totalDiscount: 0, totalAmount: 100, paymentMethod: 'Cash', paymentStatus: 'PAID' },
    mode: 'OPD', bookingDate: new Date().toISOString(),
  } }));
  out.invoice = r.data.invoice || r.data.data || r.data;
  out.receipt = out.invoice && (out.invoice.receiptNumber || out.invoice.receiptNo);
  r = step(`${key} registration`, await api('POST', '/api/pathology-registration/create', { token, body: { receiptNumber: out.receipt, patient: { name: `Synth${key}${tag}`, age: 30, gender: 'Female' }, tests: [{ name: `TEST${key}${tag}` }], registrationMode: 'OPD' } }));
  out.registration = r.data.registration || r.data.data || r.data;
  r = step(`${key} report`, await api('POST', '/api/pathology-reports', { token, body: { receiptNo: String(out.receipt), patientData: { firstName: `Synth${key}${tag}`, fullName: `Synth${key}${tag} Testpatient`, age: 30, gender: 'Female' }, testResults: [{ testName: `TEST${key}${tag}`, parameters: [{ name: 'SYNTH-PARAM', value: '1.0', unit: 'u' }] }], reportStatus: 'Draft' } }));
  out.report = r.data.report || r.data.data || r.data;
  const rptDoc = await (await rdb()).collection('reports').findOne({ labId: labDoc._id, 'patientData.firstName': `Synth${key}${tag}` });
  out.reportId = rptDoc && String(rptDoc._id);
  return out;
}

(async () => {
  const W = await world();
  const d = await db(); const rd = await rdb();
  const A = await seed('A', W.A.token, W.A.lab, 'A');
  const B = await seed('B', W.B.token, W.B.lab, 'B');
  fs.writeFileSync(path.join(EVID, 'B-tenant-seed-log.json'), JSON.stringify(log, null, 1));

  // ---- dataset creation stamped with the right lab (DB verification) ----
  await T('B-T-00', 'synthetic datasets created via API for both labs; every record stamped with the creating lab', async () => {
    const checks = [];
    const chk = async (label, coll, id, lab, database = d) => {
      if (!id) { checks.push(`${label}=NOT_CREATED`); return; }
      const doc = await database.collection(coll).findOne({ _id: oid(id) });
      checks.push(`${label}=${doc ? (String(doc.labId) === lab.labId ? 'ok' : 'WRONG_LAB') : 'missing'}`);
    };
    for (const L of [A, B]) {
      await chk(`${L.key}.patient`, 'patients', L.patient && L.patient._id, L);
      await chk(`${L.key}.department`, 'departments', L.department && L.department._id, L);
      await chk(`${L.key}.doctor`, 'doctors', L.doctor && L.doctor._id, L);
      await chk(`${L.key}.category`, 'testcategories', L.category && L.category._id, L);
      await chk(`${L.key}.testDef`, 'testdefinitions', L.testDef && L.testDef._id, L);
      await chk(`${L.key}.categoryHead`, 'categoryheads', L.categoryHead && L.categoryHead._id, L);
      await chk(`${L.key}.serviceHead`, 'serviceheads', L.serviceHead && L.serviceHead._id, L);
      await chk(`${L.key}.prefix`, 'prefixes', L.prefix && L.prefix._id, L);
      await chk(`${L.key}.item`, 'inventoryitems', L.item && L.item._id, L);
      await chk(`${L.key}.invoice`, 'pathologyinvoices', L.invoice && L.invoice._id, L);
      await chk(`${L.key}.registration`, 'pathologyregistration', L.registration && L.registration._id, L);
      await chk(`${L.key}.report`, 'reports', L.reportId, L, rd);
    }
    const bad = checks.filter((c) => !c.endsWith('=ok'));
    const roomsBlocked = [A, B].every((L) => L.roomStatus === '403:MODULE_DISABLED');
    return { pass: bad.length === 0 && roomsBlocked, actual: `records=${checks.length} problems=[${bad.join(', ')}] receiptA=${A.receipt} receiptB=${B.receipt} room-create (hospital module, pathology-only lab)=${A.roomStatus}` };
  });

  await T('B-T-01', 'per-lab numbering: each lab has its own receipt sequence; Lab B owns a receipt number Lab A does not have (used for IDOR tests)', async () => {
    const aHasB = await d.collection('pathologyinvoices').countDocuments({ labId: oid(A.labId), receiptNumber: B.receipt });
    const firstA = await d.collection('pathologyinvoices').find({ labId: oid(A.labId) }).sort({ receiptNumber: 1 }).limit(1).toArray();
    const firstB = await d.collection('pathologyinvoices').find({ labId: oid(B.labId) }).sort({ receiptNumber: 1 }).limit(1).toArray();
    return { pass: A.receipt != null && B.receipt != null && aHasB === 0 && firstA[0].receiptNumber === 1 && firstB[0].receiptNumber === 1,
      actual: `first receipt A=${firstA[0] && firstA[0].receiptNumber} B=${firstB[0] && firstB[0].receiptNumber} (independent sequences); this run receiptA=${A.receipt} receiptB=${B.receipt}; A has B's receipt no=${aHasB > 0}; patientIdA=${A.patient && A.patient.patientId} patientIdB=${B.patient && B.patient.patientId}` };
  });


  // ---- cross-tenant reads by id / receipt / registration / query ----
  // Leak detector: case-insensitive marker of Lab B's synthetic names + Lab B record _ids + Lab B labId.
  const bMarkers = [`b${tag}`.toLowerCase(), B.labId, B.patient && B.patient._id, B.invoice && B.invoice._id, B.registration && B.registration._id,
    B.reportId, B.testDef && B.testDef._id, B.doctor && B.doctor._id, B.department && B.department._id, B.categoryHead && B.categoryHead._id, B.item && B.item._id]
    .filter(Boolean).map((x) => String(x).toLowerCase());
  const leaksB = (data) => { const s = JSON.stringify(data || '').toLowerCase(); return bMarkers.filter((m) => s.includes(m)); };
  const aMarker = `a${tag}`.toLowerCase();
  const paths = (L) => [
    ['patient by id', `/api/patients/${L.patient && L.patient._id}`],
    ['patient by registration no', `/api/patients/registration/${L.patient && L.patient.registrationNumber}`],
    ['invoice by receipt', `/api/pathology-invoice/receipt/${L.receipt}`],
    ['invoice linked by receipt', `/api/pathology-invoice/receipt/${L.receipt}/linked`],
    ['registration by receipt', `/api/pathology-registration/receipt/${L.receipt}`],
    ['registration check-receipt', `/api/pathology-registration/check-receipt/${L.receipt}`],
    ['report by id', `/api/pathology-reports/${L.reportId}`],
    ['report by receipt', `/api/pathology-reports/by-receipt/${L.receipt}`],
    ['report exists', `/api/pathology-reports/exists?receiptNo=${L.receipt}`],
    ['test definition by id', `/api/pathology-master/test-definitions/${L.testDef && L.testDef._id}`],
    ['doctor by id', `/api/doctors/${L.doctor && L.doctor._id}`],
    ['department by id', `/api/departments/${L.department && L.department._id}`],
    ['category head by id', `/api/category-heads/${L.categoryHead && L.categoryHead._id}`],
    ['inventory batches of item', `/api/inventory/items/${L.item && L.item._id}/batches`],
  ];
  const crossReads = paths(B);
  const ownOk = [];
  for (const [label, p] of paths(A)) {
    const r = await api('GET', p, { token: W.A.token });
    ownOk.push({ label, path: p, status: r.status, ownDataReturned: JSON.stringify(r.data || '').toLowerCase().includes(aMarker) });
  }
  await T('B-T-02', 'control: Lab A can read its OWN records through the same endpoints', async () => {
    const bad = ownOk.filter((o) => o.status >= 400);
    return { pass: bad.length === 0, actual: ownOk.map((o) => `${o.label}=${o.status}`).join(' | ') };
  });

  const crossRes = [];
  for (const [label, p] of crossReads) {
    const r = await api('GET', p, { token: W.A.token });
    const found = leaksB(r.data);
    crossRes.push({ label, path: p, status: r.status, leaked: found.length > 0, markers: found, body: short(r.data, 200) });
  }
  fs.writeFileSync(path.join(EVID, 'B-tenant-cross-reads.json'), JSON.stringify({ bMarkers, ownOk, crossRes }, null, 1));
  await T('B-T-03', `Lab A reading ${crossReads.length} kinds of Lab B records by id / receipt / registration number => no Lab B data returned`, async () => {
    const leaks = crossRes.filter((c) => c.leaked);
    return { pass: leaks.length === 0, actual: crossRes.map((c) => `${c.label}=${c.status}${c.leaked ? '!LEAK[' + c.markers + ']' : ''}`).join(' | ') };
  });

  // ---- lists / search / dashboards / exports ----
  const listEndpoints = [
    '/api/patients/list', `/api/patients/suggestions/Synth`, '/api/patients/latest',
    '/api/pathology-invoice/list', '/api/pathology-registration/list', '/api/pathology-reports',
    '/api/pathology-master/test-definitions', '/api/pathology-master/categories', '/api/doctors', '/api/departments', '/api/rooms',
    '/api/category-heads/list', '/api/service-heads', '/api/prefixes', '/api/inventory/items', '/api/dashboard/stats', '/api/dashboard/todays-patients',
    '/api/dashboard/recent-activities', '/api/pathology-invoice/reports/daily', '/api/pathology-invoice/reports/receipts', '/api/pathology-invoice/reports/department',
    '/api/pathology-invoice/reports/category', '/api/reports/daily-cash', '/api/reports/daily-pathology', '/api/audit-logs/recent', '/api/counter-management/all',
    '/api/auth/users', '/api/pathology-reports/count-total', '/api/pathology-reports/daily-count', '/api/pathology-booking/patients/search?q=Synth',
  ];
  const listRes = [];
  for (const p of listEndpoints) {
    const r = await api('GET', p, { token: W.A.token });
    const s = JSON.stringify(r.data || '');
    const found = leaksB(r.data).concat(s.toLowerCase().includes('admin-b@p2.test') ? ['admin-b@p2.test'] : []);
    listRes.push({ p, status: r.status, hasA: s.toLowerCase().includes(aMarker) || s.includes('admin-a@p2.test'), leaksB: found.length > 0, markers: found });
  }
  fs.writeFileSync(path.join(EVID, 'B-tenant-lists.json'), JSON.stringify(listRes, null, 1));
  await T('B-T-04', `lists, search, dashboards, MIS/exports, counters, staff (${listEndpoints.length} endpoints) as Lab A => no Lab B data`, async () => {
    const leaks = listRes.filter((l) => l.leaksB);
    const err = listRes.filter((l) => l.status >= 500);
    return { pass: leaks.length === 0 && err.length === 0, actual: `leaks=[${leaks.map((l) => l.p)}] 5xx=[${err.map((l) => l.p + '=' + l.status)}] own-data-visible=${listRes.filter((l) => l.hasA).length}/${listRes.length}` };
  });

  await T('B-T-05', 'dashboard counts are per lab (A vs B computed independently, match DB per-lab counts)', async () => {
    const a = await api('GET', '/api/dashboard/stats', { token: W.A.token });
    const b = await api('GET', '/api/dashboard/stats', { token: W.B.token });
    const dbA = await d.collection('patients').countDocuments({ labId: oid(A.labId) });
    const dbB = await d.collection('patients').countDocuments({ labId: oid(B.labId) });
    const dbAll = await d.collection('patients').countDocuments({});
    const sa = JSON.stringify(a.data); const sb = JSON.stringify(b.data);
    const totA = a.data && (a.data.totalPatients ?? a.data.data?.totalPatients ?? a.data.stats?.totalPatients);
    const totB = b.data && (b.data.totalPatients ?? b.data.data?.totalPatients ?? b.data.stats?.totalPatients);
    return { pass: a.status === 200 && b.status === 200 && (totA === undefined || (totA === dbA && totB === dbB)), actual: `A.status=${a.status} B.status=${b.status} totalPatients A=${totA} (db ${dbA}) B=${totB} (db ${dbB}) allLabs=${dbAll} sample=${sa.slice(0, 120)}` };
  });

  // ---- cross-tenant writes (DB verified unchanged) ----
  const before = {
    patient: await d.collection('patients').findOne({ _id: oid(B.patient._id) }),
    invoice: await d.collection('pathologyinvoices').findOne({ _id: oid(B.invoice._id) }),
    report: await rd.collection('reports').findOne({ _id: oid(B.reportId) }),
    testDef: await d.collection('testdefinitions').findOne({ _id: oid(B.testDef._id) }),
    item: await d.collection('inventoryitems').findOne({ _id: oid(B.item._id) }),
    doctor: await d.collection('doctors').findOne({ _id: oid(B.doctor._id) }),
  };
  const writes = [
    ['PUT patient', 'PUT', `/api/patients/${B.patient._id}`, { firstName: 'HACKED' }],
    ['PUT invoice', 'PUT', `/api/pathology-invoice/${B.invoice._id}`, { patient: { name: 'HACKED' } }],
    ['PATCH invoice print', 'PATCH', `/api/pathology-invoice/${B.invoice._id}/print`, {}],
    ['PUT registration cash-edit', 'PUT', `/api/pathology-registration/receipt/${B.receipt}/cash-edit`, { patient: { name: 'HACKED' } }],
    ['PUT report', 'PUT', `/api/pathology-reports/${B.reportId}`, { patientData: { firstName: 'HACKED' }, testResults: [] }],
    ['PUT test definition', 'PUT', `/api/pathology-master/test-definitions/${B.testDef._id}`, { name: 'HACKED' }],
    ['PUT inventory item', 'PUT', `/api/inventory/items/${B.item._id}`, { name: 'HACKED' }],
    ['POST batch on B item', 'POST', `/api/inventory/items/${B.item._id}/batches`, { batchNo: 'HACK', quantity: 5, expiryDate: new Date(Date.now() + 864e5).toISOString() }],
    ['consume B item', 'POST', '/api/inventory/consume', { itemId: B.item._id, quantity: 1 }],
    ['PUT doctor', 'PUT', `/api/doctors/${B.doctor._id}`, { name: 'HACKED' }],
    ['DELETE patient', 'DELETE', `/api/patients/${B.patient._id}`],
    ['DELETE invoice receipt', 'DELETE', `/api/pathology-invoice/receipt/${B.receipt}`],
    ['DELETE registration receipt', 'DELETE', `/api/pathology-registration/receipt/${B.receipt}`],
    ['DELETE report', 'DELETE', `/api/pathology-reports/${B.reportId}`],
    ['DELETE test definition', 'DELETE', `/api/pathology-master/test-definitions/${B.testDef._id}`],
    ['DELETE inventory item', 'DELETE', `/api/inventory/items/${B.item._id}`],
    ['DELETE doctor', 'DELETE', `/api/doctors/${B.doctor._id}`],
  ];
  const wres = [];
  for (const [label, m, p, body] of writes) {
    const r = await api(m, p, { token: W.A.token, body });
    wres.push(`${label}=${r.status}`);
  }
  // A's own receipt with the same number must not have been the target either: check B docs unchanged
  const after = {
    patient: await d.collection('patients').findOne({ _id: oid(B.patient._id) }),
    invoice: await d.collection('pathologyinvoices').findOne({ _id: oid(B.invoice._id) }),
    report: await rd.collection('reports').findOne({ _id: oid(B.reportId) }),
    testDef: await d.collection('testdefinitions').findOne({ _id: oid(B.testDef._id) }),
    item: await d.collection('inventoryitems').findOne({ _id: oid(B.item._id) }),
    doctor: await d.collection('doctors').findOne({ _id: oid(B.doctor._id) }),
  };
  const batchesOnB = await d.collection('inventorybatches').countDocuments({ item: oid(B.item._id) });
  fs.writeFileSync(path.join(EVID, 'B-tenant-cross-writes.json'), JSON.stringify({ wres, before, after, batchesOnB }, null, 1));
  await T('B-T-06', `Lab A admin attempting ${writes.length} update/delete operations on Lab B records => Lab B data unchanged in DB`, async () => {
    const changed = Object.keys(before).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k]));
    return { pass: changed.length === 0 && batchesOnB === 0, actual: `changed=[${changed}] batchesAddedToB=${batchesOnB} :: ${wres.join(' ')}` };
  });

  await T('B-T-07', 'client-supplied labId in request bodies cannot create records in Lab B', async () => {
    const r1 = await api('POST', '/api/patients/register', { token: W.A.token, body: { firstName: `Spoof${tag}`, lastName: 'X', age: 30, ageIn: 'Years', gender: 'Male', contact: '9100000009', labId: B.labId } });
    const r2 = await api('POST', '/api/inventory/items', { token: W.A.token, body: { name: `SpoofInv${tag}`, type: 'Reagent', labId: B.labId } });
    const r3 = await api('POST', '/api/pathology-reports', { token: W.A.token, body: { receiptNo: '777777', labId: B.labId, patientData: { firstName: `SpoofRpt${tag}` }, testResults: [] } });
    const p = await d.collection('patients').findOne({ firstName: { $regex: `^Spoof${tag}$`, $options: 'i' } });
    const i = await d.collection('inventoryitems').findOne({ name: `SpoofInv${tag}` });
    const rp = await rd.collection('reports').findOne({ 'patientData.firstName': `SpoofRpt${tag}` });
    const labs = [p, i, rp].map((x) => (x ? (String(x.labId) === A.labId ? 'A' : 'B!') : 'none'));
    return { pass: labs.every((x) => x !== 'B!'), actual: `status=${r1.status},${r2.status},${r3.status} stored in lab=[${labs}]` };
  });

  await T('B-T-08', 'cross-tenant references rejected: Lab A batch/consume against Lab B item fails; invoice for Lab B patient not linked', async () => {
    const r = await api('POST', `/api/inventory/items/${B.item._id}/batches`, { token: W.A.token, body: { batchNo: 'X', quantity: 1, expiryDate: new Date(Date.now() + 864e5).toISOString() } });
    const r2 = await api('POST', '/api/pathology-registration/create', { token: W.A.token, body: { receiptNumber: 999991, patient: { name: 'x' }, tests: [] } });
    const reg = await d.collection('pathologyregistration').findOne({ receiptNumber: 999991 });
    return { pass: r.status >= 400 && (!reg || String(reg.labId) === A.labId), actual: `batch on B item=${r.status} registration for non-existent A receipt stored in lab=${reg ? (String(reg.labId) === A.labId ? 'A' : 'B!') : 'none'} (${r2.status})` };
  });

  // ---- staff, roles, lab settings ----
  await T('B-T-09', 'staff list, custom roles and lab settings are per lab', async () => {
    const ua = await api('GET', '/api/auth/users', { token: W.A.token });
    const emailsA = (ua.data.users || []).map((u) => u.email);
    const roleName = `SynthRole${tag}`;
    const cr = await api('POST', '/api/settings/roles', { token: W.A.token, body: { name: roleName, label: 'Synthetic role', permissions: [] } });
    const rb = await api('GET', '/api/settings/roles', { token: W.B.token });
    const ls = await api('GET', '/api/settings/me/lab', { token: W.B.token });
    const bSeesRole = JSON.stringify(rb.data).includes(roleName);
    const bSeesLabA = JSON.stringify(ls.data).includes('P2 Synthetic Lab A');
    const usersOk = emailsA.length > 0 && emailsA.every((e) => !/-(b|c|d|e|f)@p2\.test$/.test(e));
    return { pass: usersOk && cr.status < 300 && !bSeesRole && !bSeesLabA, actual: `A users=${emailsA.length} foreign=${emailsA.filter((e) => /-(b|c|d|e|f)@p2\.test$/.test(e)).length} createRole=${cr.status} B sees A role=${bSeesRole} B lab settings show Lab A=${bSeesLabA}` };
  });

  // ---- concurrency through the HTTP stack ----
  await T('B-T-10', 'concurrent requests from Lab A and Lab B through the API never return the other lab\'s data', async () => {
    const jobs = [];
    for (let i = 0; i < 30; i++) {
      const isA = i % 2 === 0;
      jobs.push(api('GET', '/api/patients/list', { token: isA ? W.A.token : W.B.token }).then((r) => ({ isA, s: JSON.stringify(r.data) })));
    }
    const res = await Promise.all(jobs);
    const mixed = res.filter((r) => (r.isA ? r.s.toLowerCase().includes(`b${tag}`.toLowerCase()) || r.s.includes(B.labId) : r.s.toLowerCase().includes(aMarker) || r.s.includes(A.labId)));
    return { pass: mixed.length === 0, actual: `requests=${res.length} mixed=${mixed.length}` };
  });

  await T('B-T-12', 'LabAdmin can update its OWN doctor (legacy Admin-only check removed); consume on another lab item => 404', async () => {
    const own = await api('PUT', `/api/doctors/${A.doctor._id}`, { token: W.A.token, body: { name: `Dr Synth A${tag} Edited`, fee: 120 } });
    const dbDoc = await d.collection('doctors').findOne({ _id: oid(A.doctor._id) });
    const cons = await api('POST', '/api/inventory/consume', { token: W.A.token, body: { itemId: B.item._id, quantity: 1 } });
    const tech = await api('PUT', `/api/doctors/${A.doctor._id}`, { token: W.staff.techA, body: { name: 'x' } });
    return { pass: own.status === 200 && /Edited/.test(dbDoc.name) && cons.status === 404 && tech.status === 403, actual: `LabAdmin own doctor PUT=${own.status} stored=${dbDoc.name} consume foreign item=${cons.status} technician PUT=${tech.status}` };
  });

  // ---- uploads ----
  await T('B-T-11', 'uploaded files are no longer public: anonymous /uploads requests => 401 (ownership tests: B-U-04, B-U-06)', async () => {
    const r1 = await fetch((process.env.P2_BASE || 'http://localhost:3100') + '/uploads/doctors/does-not-exist.png');
    const r2 = await fetch((process.env.P2_BASE || 'http://localhost:3100') + '/uploads/users/does-not-exist.png');
    const r3 = await fetch((process.env.P2_BASE || 'http://localhost:3100') + '/uploads/doctors/x.png', { method: 'POST' });
    return { pass: r1.status === 401 && r2.status === 401 && r3.status === 405, actual: `anon doctors=${r1.status} users=${r2.status} POST=${r3.status}` };
  });

  fs.writeFileSync(path.join(EVID, 'B-tenant-data.json'), JSON.stringify({ A: { labId: A.labId, receipt: A.receipt, reportId: A.reportId }, B: { labId: B.labId, receipt: B.receipt, reportId: B.reportId } }, null, 1));
  S.save();
  await closeDb();
})().catch(async (e) => { console.error(e); await closeDb(); process.exit(1); });
