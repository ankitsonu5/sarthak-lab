// DEMO data seed — isolated demo database only (refuses non-local MongoDB). Synthetic people and values.
// Creates: demo SuperAdmin (demo DB only), demo lab + LabAdmin, 5 staff, 5 doctors, 20 tests, 20 patients,
// ~45 visits over the last 30 days (invoices paid/unpaid/partial, sample registrations, results, verified reports),
// pending tests, inventory, home-collection requests. Every record is created through the real API.
// Usage: bash backend/demo/start-demo.sh   (starts backend on :3200 and runs this)
const path = require('path');
const crypto = require('crypto');
const ROOT = path.resolve(__dirname, '..');
const { MongoClient, ObjectId } = require(path.join(ROOT, 'node_modules', 'mongodb'));

const BASE = process.env.DEMO_BASE || 'http://localhost:3200';
const URI = process.env.MONGODB_URI;
const RDB = process.env.REPORTS_DB_NAME;
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/.test(URI || '')) { console.error('REFUSING: demo seed only runs against a local MongoDB'); process.exit(1); }

const PW = { super: 'Demo-Super-Admin!2026', admin: 'Demo-Lab-Admin!2026', staff: 'Demo-Staff-Pass!2026' };
const ADMIN = 'admin@demo-lab.test';
const DISCLAIMER = 'DEMO – NOT FOR CLINICAL USE. Synthetic data for product demonstration only.';
let seed = 20261201; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];
const round = (v, d = 1) => Math.round(v * 10 ** d) / 10 ** d;

async function api(method, p, { token, body } = {}) {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  if (r.status >= 400 && !api.quiet) console.warn('  !', method, p, r.status, String(t).slice(0, 160));
  return { status: r.status, data };
}
const login = async (email, password) => (await api('POST', '/api/auth/login', { body: { email, password } })).data.token;

(async () => {
  const cli = await MongoClient.connect(URI); const d = cli.db(); const rd = cli.db(RDB);
  if (await d.collection('labs').findOne({ email: 'lab@demo-lab.test' })) { console.log('Demo lab already exists — drop the demo DBs to reseed.'); process.exit(0); }
  const setPassword = async (email, pw) => {
    const raw = crypto.randomBytes(32).toString('hex');
    await d.collection('users').updateOne({ email }, { $set: { passwordResetToken: crypto.createHash('sha256').update(raw).digest('hex'), passwordResetPurpose: 'invite', passwordResetExpires: new Date(Date.now() + 3600e3) } });
    return api('POST', '/api/auth/create-password', { body: { token: raw, newPassword: pw } });
  };
  const daysAgo = (n, h = 10, m = 0) => { const x = new Date(); x.setDate(x.getDate() - n); x.setHours(h, m, 0, 0); return x; };

  // ---- SuperAdmin (demo DB only) -> lab -> approval -> LabAdmin ----
  const su = await login('superadmin@demo-lab.test', PW.super);
  if (!su) throw new Error('demo SuperAdmin missing (start-demo.sh bootstraps it)');
  await api('POST', '/api/lab-management/register', { body: { labName: 'DEMO Diagnostics', email: 'lab@demo-lab.test', phone: '9900000001', address: '12 Demo Street', city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001', adminFirstName: 'Demo', adminLastName: 'Admin', adminEmail: ADMIN, adminPhone: '9900000011' } });
  const lab = await d.collection('labs').findOne({ email: 'lab@demo-lab.test' });
  await api('PUT', `/api/lab-management/labs/${lab._id}/approve`, { token: su, body: {} });
  await setPassword(ADMIN, PW.admin);
  const T = await login(ADMIN, PW.admin);
  await api('POST', '/api/settings/me/lab', { token: T, body: { lab: { labName: 'DEMO Diagnostics', shortName: 'DEMO', addressLine1: '12 Demo Street', city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001', phone: '9900000001', email: 'lab@demo-lab.test', footerNote: 'Synthetic demonstration data', reportDisclaimer: DISCLAIMER } } });

  // ---- staff ----
  const STAFF = [['pathologist', 'Pathologist', 'Dr. Meera', 'Kapoor'], ['tech1', 'Technician', 'Rahul', 'Verma'], ['tech2', 'Technician', 'Pooja', 'Singh'], ['reception', 'Receptionist', 'Anita', 'Sharma'], ['pathology', 'Pathology', 'Vikas', 'Gupta']];
  for (const [k, role, fn, ln] of STAFF) {
    const email = `${k}@demo-lab.test`;
    await api('POST', '/api/auth/invite-user', { token: T, body: { email, role, firstName: fn, lastName: ln, phone: '99000001' + String(10 + STAFF.findIndex((s) => s[0] === k)).padStart(2, '0') } });
    await setPassword(email, PW.staff);
  }
  const TP = await login('pathologist@demo-lab.test', PW.staff);
  const TT = await login('tech1@demo-lab.test', PW.staff);

  // ---- departments + doctors ----
  const dep = (await api('POST', '/api/departments', { token: T, body: { name: 'PATHOLOGY', description: 'Referral department' } })).data;
  const depId = (dep.department || dep.data || dep)._id;
  const DOCS = ['Dr. Arvind Mehta', 'Dr. Sunita Rao', 'Dr. Karan Malhotra', 'Dr. Neha Joshi', 'Dr. Imran Qureshi'];
  for (const [i, name] of DOCS.entries()) await api('POST', '/api/doctors', { token: T, body: { name, fee: 300 + i * 100, gender: i % 2 ? 'Female' : 'Male', department: depId, phone: `99000002${10 + i}`, email: `doctor${i + 1}@demo-lab.test`, specialization: pick(['General Physician', 'Physician', 'Gynaecology', 'Paediatrics', 'Diabetology']) } });

  // ---- test master (20 tests). Ranges: common adult textbook ranges entered as DEMO configuration ----
  const N = (lo, hi, extra = {}) => ({ type: 'Numeric range', gender: 'Any', minAge: '', maxAge: '', lowerValue: String(lo), upperValue: String(hi), ...extra });
  const TX = (t) => ({ type: 'Text', gender: 'Any', textValue: t });
  const P = (name, nvs, gen) => ({ name, nvs, gen });
  const TESTS = [
    ['HAEMATOLOGY', 'HAEMOGLOBIN', 120, [P('Haemoglobin (g/dL)', [N(13, 17, { gender: 'Male' }), N(12, 15, { gender: 'Female' })], [9, 18, 1])]],
    ['HAEMATOLOGY', 'COMPLETE BLOOD COUNT', 350, [P('Haemoglobin (g/dL)', [N(13, 17, { gender: 'Male' }), N(12, 15, { gender: 'Female' })], [9, 18, 1]), P('Total Leucocyte Count (/cumm)', [N(4000, 11000)], [3000, 14000, 0]), P('Platelet Count (lakh/cumm)', [N(1.5, 4.5)], [0.9, 5, 2]), P('RBC Count (million/cumm)', [N(4.5, 5.5, { gender: 'Male' }), N(3.8, 4.8, { gender: 'Female' })], [3.5, 6, 2])]],
    ['HAEMATOLOGY', 'ESR', 100, [P('ESR (mm/hr)', [N(0, 15, { gender: 'Male' }), N(0, 20, { gender: 'Female' })], [2, 45, 0])]],
    ['HAEMATOLOGY', 'BLOOD GROUP', 80, [P('Blood Group', [], ['A Positive', 'B Positive', 'O Positive', 'AB Positive', 'O Negative'])]],
    ['BIOCHEMISTRY', 'BLOOD SUGAR FASTING', 60, [P('Glucose Fasting (mg/dL)', [N(70, 100)], [75, 180, 0])]],
    ['BIOCHEMISTRY', 'BLOOD SUGAR PP', 60, [P('Glucose PP (mg/dL)', [N(70, 140)], [90, 260, 0])]],
    ['BIOCHEMISTRY', 'HBA1C', 450, [P('HbA1c (%)', [N(4, 5.6)], [4.8, 9.5, 1])]],
    ['BIOCHEMISTRY', 'LIPID PROFILE', 500, [P('Total Cholesterol (mg/dL)', [N(0, 200)], [140, 280, 0]), P('Triglycerides (mg/dL)', [N(0, 150)], [70, 300, 0]), P('HDL Cholesterol (mg/dL)', [N(40, 60)], [30, 70, 0]), P('LDL Cholesterol (mg/dL)', [N(0, 100)], [60, 190, 0])]],
    ['BIOCHEMISTRY', 'LIVER FUNCTION TEST', 550, [P('Bilirubin Total (mg/dL)', [N(0.2, 1.2)], [0.3, 2.5, 1]), P('SGOT (U/L)', [N(5, 40)], [12, 95, 0]), P('SGPT (U/L)', [N(7, 56)], [10, 110, 0]), P('Alkaline Phosphatase (U/L)', [N(44, 147)], [50, 220, 0])]],
    ['BIOCHEMISTRY', 'KIDNEY FUNCTION TEST', 500, [P('Urea (mg/dL)', [N(15, 40)], [12, 70, 0]), P('Creatinine (mg/dL)', [N(0.6, 1.3)], [0.5, 2.4, 2]), P('Uric Acid (mg/dL)', [N(3.5, 7.2)], [2.8, 9.5, 1])]],
    ['BIOCHEMISTRY', 'SERUM CALCIUM', 200, [P('Calcium (mg/dL)', [N(8.5, 10.5)], [7.6, 11.2, 1])]],
    ['BIOCHEMISTRY', 'SERUM ELECTROLYTES', 350, [P('Sodium (mmol/L)', [N(135, 145)], [128, 150, 0]), P('Potassium (mmol/L)', [N(3.5, 5.1)], [3.1, 5.8, 1])]],
    ['IMMUNOLOGY', 'THYROID PROFILE (TSH)', 300, [P('TSH (uIU/mL)', [N(0.4, 4.0)], [0.2, 9, 2])]],
    ['IMMUNOLOGY', 'VITAMIN D', 1200, [P('25-OH Vitamin D (ng/mL)', [N(30, 100)], [9, 60, 1])]],
    ['IMMUNOLOGY', 'VITAMIN B12', 900, [P('Vitamin B12 (pg/mL)', [N(200, 900)], [140, 950, 0])]],
    ['IMMUNOLOGY', 'C-REACTIVE PROTEIN', 400, [P('CRP (mg/L)', [N(0, 6)], [1, 40, 1])]],
    ['SEROLOGY', 'WIDAL TEST', 150, [P('S. Typhi O', [TX('Negative')], ['Negative', 'Negative', 'Positive 1:160']), P('S. Typhi H', [TX('Negative')], ['Negative', 'Negative', 'Positive 1:160'])]],
    ['SEROLOGY', 'MALARIA ANTIGEN', 300, [P('Malaria Antigen', [TX('Negative')], ['Negative', 'Negative', 'Negative', 'Positive (P. vivax)'])]],
    ['SEROLOGY', 'DENGUE NS1 ANTIGEN', 600, [P('Dengue NS1', [TX('Negative')], ['Negative', 'Negative', 'Positive'])]],
    ['CLINICAL PATHOLOGY', 'URINE ROUTINE', 120, [P('pH', [N(4.5, 8)], [5, 7.5, 1]), P('Specific Gravity', [N(1.005, 1.03)], [1.005, 1.03, 3]), P('Protein', [TX('Nil')], ['Nil', 'Nil', 'Trace', '1+']), P('Pus Cells (/hpf)', [N(0, 5)], [1, 12, 0])]],
  ];
  const cats = {}; const defs = [];
  const ch = (await api('POST', '/api/category-heads', { token: T, body: { categoryName: 'PATHOLOGY' } })).data;
  const chId = (ch.categoryHead || ch.data || ch)._id;
  for (const [cat, name, price, params] of TESTS) {
    if (!cats[cat]) { const c = (await api('POST', '/api/pathology-master/categories', { token: T, body: { name: cat } })).data; cats[cat] = (c.category || c.data || c)._id; }
    const sh = (await api('POST', '/api/service-heads', { token: T, body: { category: chId, testName: name, price } })).data;
    const multi = params.length > 1;
    const body = { name, shortName: (sh.serviceHead || sh.data || sh)._id, category: cats[cat], testType: multi ? 'multiple' : 'single', price, method: 'DEMO',
      ...(multi ? { parameters: params.map((p, i) => ({ order: i + 1, name: p.name, inputType: p.nvs[0]?.type === 'Text' || !p.nvs.length ? 'Single Line' : 'Numeric', normalValues: p.nvs })) } : { inputType: params[0].nvs[0]?.type === 'Text' || !params[0].nvs.length ? 'Single Line' : 'Numeric', normalValues: params[0].nvs }) };
    const td = (await api('POST', '/api/pathology-master/test-definitions', { token: T, body })).data;
    defs.push({ cat, name, price, params, td: td.testDefinition || td.data || td });
  }

  // ---- patients ----
  const FIRST = ['Aarav', 'Priya', 'Rohan', 'Sneha', 'Amit', 'Kavita', 'Sanjay', 'Neelam', 'Vivek', 'Ritu', 'Manish', 'Shalini', 'Deepak', 'Anjali', 'Suresh', 'Pallavi', 'Harish', 'Geeta', 'Nitin', 'Swati'];
  const LAST = ['Sharma', 'Verma', 'Gupta', 'Singh', 'Yadav', 'Mishra', 'Tiwari', 'Srivastava', 'Pandey', 'Agarwal'];
  const patients = [];
  for (let i = 0; i < 20; i++) {
    const female = i % 2 === 1;
    const body = { firstName: FIRST[i], lastName: pick(LAST), age: 18 + Math.floor(rnd() * 60), ageIn: 'Years', gender: female ? 'Female' : 'Male', contact: `98${String(10000000 + i * 7919).slice(0, 8)}`,
      address: `${10 + i} Demo Colony`, city: 'Lucknow', post: 'Lucknow', bloodGroup: pick(['A+', 'B+', 'O+', 'AB+']), designation: female ? 'Mrs.' : 'Mr.', confirmDuplicate: true };
    const r = (await api('POST', '/api/patients/register', { token: T, body })).data;
    const pat = r.patient || r.data; patients.push({ ...body, ...pat });
    await d.collection('patients').updateOne({ _id: new ObjectId(String(pat._id)) }, { $set: { createdAt: daysAgo(30 - i), registrationDate: daysAgo(30 - i) } });
  }

  // ---- visits over 30 days ----
  const value = (p, female) => {
    const g = p.gen;
    if (typeof g[0] === 'string') return pick(g);
    const [lo, hi, dp] = g; return String(round(lo + rnd() * (hi - lo), dp));
  };
  let visits = 0, verified = 0, pendingTests = 0, unpaid = 0, partial = 0;
  for (let day = 29; day >= 0; day--) {
    const n = day === 0 ? 3 : 1 + Math.floor(rnd() * 2);
    for (let k = 0; k < n; k++) {
      const p = pick(patients); const female = p.gender === 'Female';
      const chosen = [...new Set([pick(defs), pick(defs), ...(rnd() < 0.4 ? [pick(defs)] : [])])];
      const total = chosen.reduce((s, t) => s + t.price, 0);
      const discount = rnd() < 0.2 ? Math.round(total * 0.1) : 0;
      const when = daysAgo(day, 8 + Math.floor(rnd() * 9), Math.floor(rnd() * 60));
      const doctor = pick(DOCS);
      const inv = (await api('POST', '/api/pathology-invoice/create', { token: T, body: {
        patient: { patientId: p.patientId, registrationNumber: p.patientId, name: `${p.firstName} ${p.lastName}`, age: p.age, ageIn: 'Years', gender: p.gender, phone: p.contact, address: p.address },
        doctor: { name: doctor }, department: { name: 'PATHOLOGY' },
        tests: chosen.map((t) => ({ name: t.name, testName: t.name, category: t.cat, cost: t.price, amount: t.price, quantity: 1, discount: 0, netAmount: t.price })),
        payment: { subtotal: total, totalDiscount: discount, totalAmount: total - discount, paymentMethod: pick(['Cash', 'Cash', 'UPI', 'Card']), paymentStatus: 'PAID' }, mode: 'OPD', bookingDate: when.toISOString() } })).data;
      const invoice = inv.invoice || inv.data || inv; const receipt = invoice.receiptNumber;
      const r = rnd(); const net = total - discount;
      const payUpdate = r < 0.12 ? (unpaid++, { 'payment.paymentStatus': 'UNPAID', 'payment.paidAmount': 0, 'payment.dueAmount': net })
        : r < 0.25 ? (partial++, { 'payment.paymentStatus': 'PARTIAL', 'payment.paidAmount': Math.round(net / 2), 'payment.dueAmount': net - Math.round(net / 2) })
          : { 'payment.paidAmount': net, 'payment.dueAmount': 0 };
      await d.collection('pathologyinvoices').updateOne({ labId: lab._id, receiptNumber: receipt }, { $set: { createdAt: when, bookingDate: when, 'payment.paymentDate': when, ...payUpdate } });
      await api('POST', '/api/pathology-registration/create', { token: T, body: { receiptNumber: receipt, patient: { name: `${p.firstName} ${p.lastName}`, age: p.age, gender: p.gender, patientId: p.patientId }, tests: chosen.map((t) => ({ name: t.name })), registrationMode: 'OPD', doctor: { name: doctor } } });
      await d.collection('pathologyregistration').updateOne({ labId: lab._id, receiptNumber: receipt }, { $set: { createdAt: when, registrationDate: when } });
      visits++;
      if (day <= 1 && k === 0) { pendingTests++; continue; } // sample collected, results not yet entered
      const testResults = chosen.map((t) => {
        const multi = t.params.length > 1;
        const tdParams = (t.td.parameters || []);
        return { testName: t.name, category: t.cat, testDefinitionId: String(t.td._id), parameters: t.params.map((pp, i) => ({ name: multi ? pp.name : t.name,
          parameterId: String(multi ? tdParams[i]?._id : t.td._id), result: value(pp, female), unit: '' })) };
      });
      const rep = await api('POST', '/api/pathology-reports', { token: TT, body: { receiptNo: String(receipt), registrationNo: p.patientId, doctor, department: 'PATHOLOGY',
        patientData: { firstName: p.firstName, lastName: p.lastName, age: p.age, ageIn: 'Years', gender: p.gender, phone: p.contact, registrationNumber: p.patientId }, testResults, reportDate: when.toISOString().slice(0, 10) } });
      const doc = await rd.collection('reports').findOne({ labId: lab._id, receiptNo: String(receipt) });
      if (doc) await rd.collection('reports').updateOne({ _id: doc._id }, { $set: { createdAt: when, updatedAt: when } });
      if (doc && day >= 2) { // older reports verified by the pathologist
        const v = await api('POST', `/api/pathology-reports/${doc._id}/verify`, { token: TP, body: { comment: 'Reviewed (demo)' } });
        if (v.status === 200) { verified++; const at = new Date(when.getTime() + 3 * 3600e3); await rd.collection('reports').updateOne({ _id: doc._id }, { $set: { verifiedAt: at, updatedAt: at } }); }
      }
      if (rep.status !== 201) console.warn('report failed', receipt);
    }
  }

  // ---- inventory ----
  const INV = [['EDTA Vacutainer 3 ml', 'Reagent', 'pcs', 200, 2.5], ['Fluoride Vacutainer', 'Reagent', 'pcs', 150, 3], ['Glucose Reagent Kit', 'Reagent', 'kit', 5, 1800], ['Lipid Panel Reagent', 'Reagent', 'kit', 4, 4200], ['CBC Diluent 20 L', 'Reagent', 'can', 2, 3500], ['Urine Strips (100)', 'Reagent', 'box', 10, 650], ['Microscope Slides', 'Reagent', 'box', 20, 120], ['Disposable Syringe 5 ml', 'Reagent', 'pcs', 300, 4]];
  for (const [i, [name, type, unit, qty, cost]] of INV.entries()) {
    const it = (await api('POST', '/api/inventory/items', { token: T, body: { name, type, unit, minStock: Math.ceil(qty / 4), category: /Vacutainer|Syringe|Slides|Strips/.test(name) ? 'Consumable' : 'Reagent' } })).data;
    const id = (it.item || it.data || it)._id;
    const exp = new Date(); exp.setDate(exp.getDate() + (i === 2 ? 20 : i === 4 ? -5 : 180));
    if (id) await api('POST', `/api/inventory/items/${id}/batches`, { token: T, body: { batchNo: `DEMO-B${i + 1}`, quantity: i === 3 ? 1 : qty, unitCost: cost, supplierName: 'Demo Medical Supplies', receivedDate: new Date().toISOString().slice(0, 10), expiryDate: exp.toISOString().slice(0, 10) } });
  }

  // ---- home collection requests (public self-registration by lab code) ----
  for (let i = 0; i < 5; i++) {
    const dt = new Date(); dt.setDate(dt.getDate() + 1 + i);
    await api('POST', `/api/self-registration/by-code/${lab.labCode}`, { body: { firstName: ['Rakesh', 'Sunita', 'Alok', 'Mansi', 'Tarun'][i], lastName: 'Demo', phone: `97000000${10 + i}`, age: 30 + i * 7, gender: i % 2 ? 'Female' : 'Male',
      address: `${i + 3} Gomti Nagar`, city: 'Lucknow', preferredDate: dt.toISOString().slice(0, 10), preferredTime: pick(['07:30', '08:00', '09:00']), homeCollection: i !== 4, testsNote: pick(['Fasting sugar, lipid profile', 'CBC', 'Thyroid profile', 'Vitamin D']) } });
  }

  console.log(JSON.stringify({ lab: lab.labCode, tests: defs.length, patients: patients.length, visits, verified, pendingTests, unpaid, partial, staff: STAFF.length, doctors: DOCS.length }, null, 1));
  await cli.close();
})().catch((e) => { console.error(e); process.exit(1); });
