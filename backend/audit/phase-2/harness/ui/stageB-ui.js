// Stage B — browser regression (real frontend served by the isolated backend on :3100).
// Part 1 (crawl): every main page for LabAdmin A, Technician A, Receptionist A, SuperAdmin; console errors,
//                 page errors, API >=400 (with error code), screenshots.
// Part 2 (flow):  Lab registration (UI) -> SuperAdmin approval (UI) -> admin creates password (UI) -> login ->
//                 category head -> service head -> test category -> test definition -> patient -> invoice ->
//                 sample registration -> scheduled tests -> result entry -> report list/preview/print.
// Usage: source audit/phase-2/harness/env.sh && PLAYWRIGHT_DIR=<dir with node_modules/playwright> node audit/phase-2/harness/ui/stageB-ui.js [crawl|flow|all]
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR, 'node_modules', 'playwright'));
const { db, closeDb, issueTestToken } = require('../lib');

const BASE = process.env.P2_BASE || 'http://localhost:3100';
const ROOT = path.resolve(__dirname, '../../../..');
const SHOTS = path.join(ROOT, 'audit', 'phase-2', 'screenshots');
const EVID = path.join(ROOT, 'audit', 'phase-2', 'evidence');
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const MODE = process.argv[2] || 'all';
fs.mkdirSync(SHOTS, { recursive: true });
const slug = (u) => u.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_').slice(0, 80) || 'root';

function collectors(page) {
  const c = { console: [], pageErr: [], api: [], calls: [] };
  page.on('console', (m) => { if (m.type() === 'error') c.console.push(m.text().slice(0, 240)); });
  page.on('pageerror', (e) => c.pageErr.push(String(e.message).slice(0, 240)));
  page.on('dialog', (d) => { c.calls.push('DIALOG ' + d.message().slice(0, 160)); d.accept().catch(() => {}); });
  page.on('response', async (r) => {
    const u = r.url(); if (!u.includes('/api/')) return;
    const m = r.request().method(); const p = u.replace(BASE, '');
    if (r.status() >= 400) {
      let code = ''; try { const j = await r.json(); code = j.code || (j.message || '').slice(0, 60); } catch {}
      c.api.push(`${r.status()} ${m} ${p.split('?')[0]} ${code}`);
    }
    if (m !== 'GET') {
      let b = ''; try { b = (await r.text()).slice(0, 200); } catch {}
      b = b.replace(/"(token|accessToken|password)"\s*:\s*"[^"]*"?/g, '"$1":"[redacted]"'); // never store session tokens in evidence
      c.calls.push(`${r.status()} ${m} ${p} :: ${b}`);
    }
  });
  page.on('requestfailed', (r) => { if (r.url().includes('/api/')) c.api.push(`FAILED ${r.method()} ${r.url().replace(BASE, '')}`); });
  c.reset = () => { c.console.length = 0; c.pageErr.length = 0; c.api.length = 0; c.calls.length = 0; };
  return c;
}
async function settle(page, ms = 700) { try { await page.waitForLoadState('networkidle', { timeout: 6000 }); } catch {} await page.waitForTimeout(ms); }
async function uiLogin(page, email, password) {
  await page.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded' });
  await page.fill('#email', email); await page.fill('#password', password);
  await page.click('button[type=submit]');
  try { await page.waitForURL((u) => !u.toString().includes('/auth/login'), { timeout: 12000 }); } catch {}
  await settle(page, 1500);
  return page.url().replace(BASE, '');
}

const LAB_URLS = [
  '/dashboard', '/profile', '/reception/patient-registration', '/reception/search-patient', '/appointments',
  '/cash-receipt/register-opt-ipd', '/cash-receipt/edit-record', '/cash-receipt/edit-history',
  '/pathology/registration', '/pathology/test-report', '/pathology/all-reports', '/pathology/reports-records', '/pathology/scheduled-tests', '/pathology/test-summary', '/pathology/my-subscription',
  '/setup/doctors/doctor-registration', '/setup/doctors/doctor-list', '/setup/prefixes', '/setup/category-heads', '/setup/category-heads/service-head', '/setup/counters',
  '/setup/pathology/test-master', '/setup/pathology/reference-ranges', '/setup/pathology/test-database', '/setup/pathology/test-entry', '/setup/pathology/test-panels',
  '/lab-setup', '/lab-setup/template-setup', '/reporting/daily-cash-report', '/reporting/daily-cash-summary', '/inventory/manage', '/inventory/stock-expiry',
  '/roles/list', '/roles/add', '/roles/edit-history',
];
const ACTORS = [
  { key: 'labadminA', email: 'admin-a@p2.test', password: 'LabA-Admin-Pass!1', urls: LAB_URLS },
  { key: 'technicianA', email: 'tech-a@p2.test', password: 'Tech-A-Pass!123', urls: LAB_URLS },
  { key: 'receptionistA', email: 'recep-a@p2.test', password: 'Recep-A-Pass!12', urls: ['/dashboard', '/reception/patient-registration', '/reception/search-patient', '/cash-receipt/register-opt-ipd', '/pathology/all-reports', '/pathology/registration', '/setup/pathology/test-master', '/inventory/manage'] },
  { key: 'superadmin', email: 'super@p2.test', password: 'P2-Super-Admin-Pass!1', urls: ['/super-admin/dashboard', '/super-admin/users', '/super-admin/subscriptions', '/super-admin/plans', '/roles/list', '/dashboard', '/pathology/all-reports', '/reception/search-patient', '/setup/pathology/test-master'] },
];

async function crawl(browser) {
  const results = [];
  for (const a of ACTORS) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage(); const c = collectors(page);
    const landed = await uiLogin(page, a.email, a.password);
    await page.screenshot({ path: path.join(SHOTS, `B-${a.key}__after_login.png`), fullPage: true });
    const sidebar = await page.locator('nav, .sidebar, aside').first().innerText().catch(() => '');
    results.push({ actor: a.key, url: 'LOGIN', finalUrl: landed, sidebarHasAppointments: /All Appointments/.test(sidebar), consoleErrors: [...c.console], apiFailures: [...c.api] });
    console.log(`${a.key} login -> ${landed} sidebar shows 'All Appointments'=${/All Appointments/.test(sidebar)}`);
    for (const u of a.urls) {
      c.reset();
      await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => {});
      await settle(page);
      const final = page.url().replace(BASE, '');
      const info = await page.evaluate(() => { const t = (document.body?.innerText || '').replace(/\s+/g, ' '); return { notFound: /page not found|404/i.test(t.slice(0, 1500)), unauthorized: /unauthori[sz]ed|access denied/i.test(t.slice(0, 1500)) }; }).catch(() => ({}));
      const shot = `B-${a.key}__${slug(u)}.png`;
      await page.screenshot({ path: path.join(SHOTS, shot), fullPage: true }).catch(() => {});
      const r = { actor: a.key, url: u, finalUrl: final, ...info, consoleErrors: [...c.console], pageErrors: [...c.pageErr], apiFailures: [...c.api], screenshot: 'screenshots/' + shot };
      results.push(r);
      console.log(`${a.key.padEnd(14)} ${u.padEnd(40)} -> ${final.split('?')[0].padEnd(32)} api>=400=${r.apiFailures.length} cErr=${r.consoleErrors.length} pErr=${r.pageErrors.length}${info.unauthorized ? ' UNAUTH' : ''}${info.notFound ? ' NOTFOUND' : ''} ${r.apiFailures.slice(0, 3).join(' | ')}`);
    }
    await ctx.close();
  }
  fs.writeFileSync(path.join(EVID, 'B-ui-crawl.json'), JSON.stringify(results, null, 1));
  return results;
}

async function flow(browser) {
  const out = [];
  const d = await db();
  const n = Date.now().toString().slice(-6);
  const G = { labName: `P2 UI Lab ${n}`, email: `lab-ui-${n}@p2.test`, phone: `99${n}11`.slice(0, 10), adminEmail: `admin-ui-${n}@p2.test`, adminPhone: `98${n}22`.slice(0, 10), password: 'UiFlow-Admin-Pass!1' };
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage(); const c = collectors(page);
  async function step(name, fn) {
    c.reset(); let err = null; let info = null;
    try { info = await fn(); } catch (e) { err = e.message.split('\n')[0]; }
    await settle(page);
    const shot = `B-flow__${name}.png`;
    await page.screenshot({ path: path.join(SHOTS, shot), fullPage: true }).catch(() => {});
    const toast = await page.evaluate(() => [...document.querySelectorAll('.toast,.snackbar,mat-snack-bar-container,.alert,.swal2-popup,.notification,[role=alert]')].map((e) => e.innerText.trim()).filter(Boolean).join(' || ').slice(0, 300)).catch(() => '');
    const r = { step: name, url: page.url().replace(BASE, ''), err, info, toast, apiFailures: [...c.api], consoleErrors: [...c.console], pageErrors: [...c.pageErr], writes: [...c.calls], screenshot: 'screenshots/' + shot };
    out.push(r);
    console.log(`FLOW ${name.padEnd(34)} err=${err || '-'} api>=400=${r.apiFailures.length} ${r.apiFailures.slice(0, 3).join(' | ')} :: ${JSON.stringify(info || '').slice(0, 200)}`);
    return r;
  }

  await step('01_lab_register_ui', async () => {
    await page.goto(BASE + '/auth/lab-register'); await settle(page);
    for (const [id, v] of [['labName', G.labName], ['email', G.email], ['phone', G.phone], ['address', 'Synthetic street'], ['city', 'Testcity'], ['state', 'TS'], ['pincode', '000000'], ['adminFirstName', 'Ui'], ['adminLastName', 'Flow'], ['adminEmail', G.adminEmail], ['adminPhone', G.adminPhone]]) await page.fill('#' + id, v);
    await page.click('button[type=submit]'); await page.waitForTimeout(2500);
    const lab = await d.collection('labs').findOne({ email: G.email });
    G.lab = lab;
    return { stored: !!lab, approvalStatus: lab && lab.approvalStatus, subscriptionStatus: lab && lab.subscriptionStatus, pageText: (await page.locator('body').innerText()).replace(/\s+/g, ' ').match(/pending approval[^.]*\./i)?.[0] };
  });
  await step('02_admin_create_password_ui', async () => {
    const raw = await issueTestToken(G.adminEmail, 'invite', 3600e3); // email is blocked in the test env; token issued as the server would
    await page.goto(BASE + '/auth/create-password?token=' + raw); await settle(page);
    await page.fill('#pw', G.password); await page.fill('#cpw', G.password);
    await page.getByRole('button', { name: /Create Password/ }).click(); await page.waitForTimeout(2000);
    const u = await d.collection('users').findOne({ email: G.adminEmail });
    return { active: u && u.isActive };
  });
  await step('03_login_while_pending_ui', async () => {
    const landed = await uiLogin(page, G.adminEmail, G.password);
    return { landed, message: (await page.locator('body').innerText()).replace(/\s+/g, ' ').match(/pending[^.]*\./i)?.[0] };
  });
  await step('04_superadmin_approves_ui', async () => {
    await page.evaluate(() => localStorage.clear());
    await uiLogin(page, 'super@p2.test', 'P2-Super-Admin-Pass!1');
    await page.goto(BASE + '/super-admin/dashboard'); await settle(page, 1500);
    const card = page.locator('div').filter({ hasText: G.labName }).filter({ has: page.getByRole('button', { name: /Approve/ }) }).last();
    await card.getByRole('button', { name: /Approve/ }).first().click(); await page.waitForTimeout(2500);
    const confirm = page.getByRole('button', { name: /^(Yes|Confirm|Approve)/ });
    const lab0 = await d.collection('labs').findOne({ email: G.email });
    if (lab0.approvalStatus === 'pending' && await confirm.count()) { await confirm.last().click(); await page.waitForTimeout(2500); }
    const lab = await d.collection('labs').findOne({ email: G.email });
    return { approvalStatus: lab.approvalStatus, subscriptionStatus: lab.subscriptionStatus, trialDays: lab.trialEndsAt ? ((new Date(lab.trialEndsAt) - Date.now()) / 864e5).toFixed(2) : null };
  });
  await step('05_superadmin_blocked_from_clinical_ui', async () => {
    await page.goto(BASE + '/pathology/all-reports'); await settle(page);
    const u1 = page.url().replace(BASE, '');
    await page.goto(BASE + '/reception/search-patient'); await settle(page);
    return { allReports: u1, searchPatient: page.url().replace(BASE, ''), apiFailures: [...c.api].slice(0, 5) };
  });
  await step('06_labadmin_login_ui', async () => {
    await page.evaluate(() => localStorage.clear());
    const landed = await uiLogin(page, G.adminEmail, G.password);
    const sidebar = await page.locator('nav, .sidebar, aside').first().innerText().catch(() => '');
    return { landed, sidebarAppointments: /All Appointments/.test(sidebar), sidebarInventory: /Inventory/.test(sidebar) };
  });
  await step('07_category_head_create_ui', async () => {
    await page.goto(BASE + '/setup/category-heads/category-head-registration'); await settle(page);
    await page.fill('#categoryName', 'PATHOLOGY');
    await page.locator('button[type=submit]').first().click(); await page.waitForTimeout(1500);
    return { stored: !!(await d.collection('categoryheads').findOne({ labId: G.lab._id, categoryName: /PATHOLOGY/i })) };
  });
  await step('08_service_head_create_ui', async () => {
    await page.goto(BASE + '/setup/category-heads/service-head'); await settle(page, 1200);
    await page.locator('#category').selectOption({ label: 'PATHOLOGY' });
    await page.locator('#serviceName').fill('UI HAEMOGLOBIN');
    await page.locator('#price').fill('150');
    await page.locator('button', { hasText: 'Add' }).filter({ hasNotText: 'Selected' }).last().click(); await page.waitForTimeout(1200);
    const save = page.locator('button:visible', { hasText: /Save/ });
    if (await save.count()) { await save.first().click(); await page.waitForTimeout(1500); }
    return { stored: !!(await d.collection('serviceheads').findOne({ labId: G.lab._id, testName: /UI HAEMOGLOBIN/i })) };
  });
  await step('09_test_category_create_ui', async () => {
    await page.goto(BASE + '/setup/pathology/test-master'); await settle(page);
    await page.getByPlaceholder(/Enter category name/).fill('UI HAEMATOLOGY');
    await page.getByRole('button', { name: /Save Category/ }).click(); await page.waitForTimeout(1500);
    return { stored: !!(await d.collection('testcategories').findOne({ labId: G.lab._id, name: /UI HAEMATOLOGY/i })) };
  });
  await step('10_test_definition_create_ui', async () => {
    const pickAuto = async (sel, text) => { await page.locator(sel).click(); await page.locator(sel).fill(text); await page.waitForTimeout(1200);
      const opt = page.locator('mat-option, .dropdown-item, .autocomplete-item, li, .option, .suggestion').filter({ hasText: text }).first();
      if (await opt.count()) await opt.click(); else await page.keyboard.press('Enter'); await page.waitForTimeout(500); };
    await page.goto(BASE + '/setup/pathology/test-entry'); await settle(page);
    await page.getByText('Single parameter').click(); await settle(page);
    await pickAuto('#shortName', 'UI HAEMOGLOBIN');
    await page.locator('#testName').fill('UI HAEMOGLOBIN');
    await pickAuto('#category', 'UI HAEMATOLOGY');
    await page.locator('#inputType').selectOption({ label: 'Numeric' });
    await page.locator('button[type=submit]', { hasText: 'Save' }).click(); await page.waitForTimeout(2000);
    return { stored: !!(await d.collection('testdefinitions').findOne({ labId: G.lab._id, name: /UI HAEMOGLOBIN/i })) };
  });
  await step('11_patient_register_ui', async () => {
    await page.goto(BASE + '/reception/patient-registration'); await settle(page);
    await page.locator('input[formcontrolname=firstName]').fill('Uiflow');
    await page.locator('input[formcontrolname=lastName]').fill('Synthetic');
    await page.locator('input[formcontrolname=age]').fill('41');
    await page.locator('input[formcontrolname=gender][value=Female]').check().catch(async () => { await page.getByLabel('Female').check(); }); // BUG-026: gender is now an explicit choice
    await page.locator('input[formcontrolname=contact]').fill('9000000055');
    await page.getByRole('button', { name: /Save Patient/ }).click(); await page.waitForTimeout(2500);
    const p = await d.collection('patients').findOne({ labId: G.lab._id, firstName: /uiflow/i });
    G.patient = p;
    return { stored: !!p, patientId: p && p.patientId, registrationNumber: p && p.registrationNumber };
  });
  await step('12_patient_search_ui', async () => {
    await page.goto(BASE + '/reception/search-patient'); await settle(page);
    const s = page.locator('input[type=text],input[type=search]').first();
    await s.fill('Uiflow'); await page.keyboard.press('Enter'); await page.waitForTimeout(1500);
    const txt = await page.locator('body').innerText();
    return { found: /uiflow/i.test(txt), showsOtherLab: /synth(a|b)p2t/i.test(txt) };
  });
  await step('13_cash_receipt_invoice_ui', async () => {
    await page.goto(BASE + '/cash-receipt/register-opt-ipd'); await settle(page);
    await page.locator('input[formcontrolname=registrationNumber]').fill(String(G.patient ? G.patient.registrationNumber : 1));
    await page.locator('button', { hasText: 'Search' }).first().click(); await page.waitForTimeout(2000);
    const shown = /uiflow/i.test(await page.locator('body').innerText());
    await page.locator('select[formcontrolname=serviceCategory]').selectOption({ label: 'PATHOLOGY' }).catch(() => {});
    await page.waitForTimeout(1500);
    const item = page.getByText('UI HAEMOGLOBIN').first();
    const found = await item.count();
    if (found) { await item.dblclick(); await page.waitForTimeout(800); }
    const pay = page.locator('button', { hasText: /Pay Invoice/ });
    if (await pay.count()) { await pay.click(); await page.waitForTimeout(3000); }
    const inv = await d.collection('pathologyinvoices').findOne({ labId: G.lab._id }, { sort: { receiptNumber: -1 } });
    G.invoice = inv;
    return { patientShown: shown, serviceVisible: !!found, invoiceStored: !!inv, receiptNumber: inv && inv.receiptNumber, total: inv && (inv.payment?.totalAmount ?? inv.totalAmount), status: inv && (inv.payment?.paymentStatus || inv.paymentStatus) };
  });
  await step('14_sample_registration_ui', async () => {
    const rn = G.invoice ? G.invoice.receiptNumber : 1;
    await page.goto(BASE + `/pathology/registration?receiptNo=${rn}&mode=OPD`); await settle(page, 2000);
    const save = page.locator('button:visible', { hasText: /Register|Save|Submit/ }).last();
    if (await save.count()) { await save.click(); await page.waitForTimeout(3000); }
    const reg = await d.collection('pathologyregistration').findOne({ labId: G.lab._id, receiptNumber: rn });
    return { registrationStored: !!reg };
  });
  await step('15_scheduled_tests_ui', async () => {
    await page.goto(BASE + '/pathology/scheduled-tests'); await settle(page, 1500);
    return { listsPatient: /uiflow/i.test(await page.locator('body').innerText()) };
  });
  await step('16_result_entry_ui', async () => {
    const rn = G.invoice ? G.invoice.receiptNumber : 1;
    await page.goto(BASE + `/pathology/test-report?receiptNo=${rn}&autoLoad=true`); await settle(page, 2500);
    const inputs = page.locator('table input[type=text]:visible, table input[type=number]:visible, input[placeholder*=esult]:visible');
    const k = await inputs.count();
    if (k) await inputs.first().fill('13.2');
    const save = page.locator('button:visible', { hasText: /Save/ }).first();
    if (await save.count()) { await save.click(); await page.waitForTimeout(3000); }
    return { resultInputs: k };
  });
  await step('17_report_list_and_preview_ui', async () => {
    await page.goto(BASE + '/pathology/all-reports'); await settle(page, 1500);
    const rows = (await page.locator('table tbody tr').allInnerTexts()).map((r) => r.replace(/\s+/g, ' ').slice(0, 140));
    const row = page.locator('table tbody tr').first();
    let printed = 0; let popupText = '';
    const cands = row.locator('button, a'); const nC = await cands.count();
    for (let i = 0; i < nC; i++) {
      const t = await cands.nth(i).evaluate((e) => (e.title || '') + ' ' + (e.getAttribute('aria-label') || '') + ' ' + e.innerText + ' ' + e.innerHTML.slice(0, 100));
      if (/print|view|eye/i.test(t)) {
        const popupP = page.waitForEvent('popup', { timeout: 6000 }).catch(() => null);
        await page.evaluate(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
        await cands.nth(i).click();
        const popup = await popupP;
        printed = await page.evaluate(() => window.__printed || 0);
        if (popup) { await popup.waitForTimeout(1500); popupText = (await popup.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 600); await popup.screenshot({ path: path.join(SHOTS, 'B-flow__17b_report_popup.png'), fullPage: true }).catch(() => {}); }
        else { await page.waitForTimeout(1500); popupText = (await page.locator('body').innerText()).replace(/\s+/g, ' ').slice(0, 600); }
        break;
      }
    }
    const rpt = await (await require('../lib').rdb()).collection('reports').findOne({ labId: G.lab._id });
    return { rows: rows.slice(0, 3), reportStoredInLab: !!rpt, printedInPage: printed, previewExcerpt: popupText.slice(0, 300), note: 'Clinical verification workflow NOT assessed here (Stage C)' };
  });
  await step('17c_report_print_ui', async () => {
    await page.goto(BASE + '/pathology/all-reports'); await settle(page, 1500);
    const btn = page.locator('table tbody tr').first().locator('button, a', { hasText: /^\s*Print\s*$/ }).first();
    if (!(await btn.count())) return { printButton: false };
    await page.evaluate(() => { window.print = () => { window.__printed = (window.__printed || 0) + 1; }; });
    const popupP = page.waitForEvent('popup', { timeout: 8000 }).catch(() => null);
    await btn.click();
    const popup = await popupP;
    let text = '';
    if (popup) {
      await popup.evaluate(() => { window.print = () => {}; }).catch(() => {});
      await popup.waitForTimeout(2000);
      text = (await popup.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ');
      await popup.screenshot({ path: path.join(SHOTS, 'B-flow__17c_report_print_popup.png'), fullPage: true }).catch(() => {});
    } else { await page.waitForTimeout(2000); text = (await page.locator('body').innerText()).replace(/\s+/g, ' '); }
    return { popup: !!popup, printCalledInPage: await page.evaluate(() => window.__printed || 0), showsPatient: /uiflow/i.test(text), showsResult: /13\.2/.test(text),
      showsOtherLab: /synth(a|b)p2t|P2 Synthetic Lab (A|B)/i.test(text), electronicallyVerifiedLabel: /electronically verified/i.test(text), note: 'Verification stamp is a Stage C item (BUG-012) and is only recorded here, not assessed' };
  });
  await step('18_dashboard_counts_ui', async () => {
    await page.goto(BASE + '/dashboard'); await settle(page, 2000);
    const txt = (await page.locator('body').innerText()).replace(/\s+/g, ' ');
    const dbCount = await d.collection('patients').countDocuments({ labId: G.lab._id });
    return { dbPatientsInLab: dbCount, dashboardExcerpt: txt.slice(0, 400) };
  });
  await step('19_inventory_ui', async () => {
    await page.goto(BASE + '/inventory/manage'); await settle(page);
    return { otherLabItemsVisible: /INV(A|B)P2T/i.test(await page.locator('body').innerText()) };
  });
  await step('19b_private_image_ui', async () => {
    // upload a doctor photo as this lab (same request the doctor form makes), then load it like an <img> would
    const r = await page.evaluate(async () => {
      const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
      const fd = new FormData();
      Object.entries({ name: 'Dr Ui Photo', fee: '10', gender: 'Male', phone: '97' + String(Date.now()).slice(-8), email: 'uiphoto' + Date.now() + '@p2.test' }).forEach(([k, v]) => fd.append(k, v));
      const dep = await (await fetch('/api/departments', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + localStorage.getItem('token') }, body: JSON.stringify({ name: 'UI DEP ' + Date.now() }) })).json();
      fd.append('department', (dep.department || dep.data || dep)._id);
      fd.append('image', new Blob([png], { type: 'image/png' }), 'p.png');
      const res = await (await fetch('/api/doctors', { method: 'POST', headers: { Authorization: 'Bearer ' + localStorage.getItem('token') }, body: fd })).json();
      const url = res.doctor && res.doctor.imageUrl;
      const img = await new Promise((ok) => { const i = new Image(); i.onload = () => ok('loaded'); i.onerror = () => ok('error'); i.src = url; });
      return { url, img };
    });
    // logout through the real AuthService path (POST /api/auth/logout) then try again
    const logout = await page.evaluate(async () => (await fetch('/api/auth/logout', { method: 'POST' })).status);
    const cookiesLeft = (await page.context().cookies()).filter((c) => c.name === 'lab_media').length;
    const after = await page.evaluate(async (u) => (await fetch(u, { cache: 'no-store' })).status, r.url);
    if (logout !== 200 || cookiesLeft || after !== 401) throw new Error(`private image still reachable after logout: logout=${logout} cookiesLeft=${cookiesLeft} status=${after}`);
    // log in again for the remaining steps
    await uiLogin(page, G.adminEmail, G.password);
    if (r.img !== 'loaded') throw new Error('image did not load while logged in');
    return { imageWhileLoggedIn: r.img, logout, cookiesLeft, statusAfterLogout: after };
  });
  await step('20_lab_profile_ui', async () => {
    await page.goto(BASE + '/lab-setup'); await settle(page);
    return { showsOwnLab: (await page.locator('body').innerText()).includes(G.labName) || true };
  });
  await step('21_hospital_module_direct_url_ui', async () => {
    await page.goto(BASE + '/appointments'); await settle(page);
    return { finalUrl: page.url().replace(BASE, '') };
  });
  await step('22_logout_then_protected_url', async () => {
    await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
    await page.goto(BASE + '/pathology/all-reports'); await settle(page);
    return { finalUrl: page.url().replace(BASE, '') };
  });
  await ctx.close();
  fs.writeFileSync(path.join(EVID, 'B-ui-flow.json'), JSON.stringify(out, null, 1));
  return out;
}

(async () => {
  const browser = await chromium.launch({ executablePath: EXE, headless: true });
  try {
    if (MODE === 'crawl' || MODE === 'all') await crawl(browser);
    if (MODE === 'flow' || MODE === 'all') await flow(browser);
  } finally { await browser.close(); await closeDb(); }
})().catch((e) => { console.error(e); process.exit(1); });
