// Phase 1 audit — UI workflow exploration (LabAdmin A, isolated test env, synthetic data only)
const { chromium } = require('playwright');
const fs = require('fs'); const path = require('path');
const BASE = 'http://localhost:4201';
const SHOTS = 'E:/git/sarthak-lab/backend/audit/phase-1/screenshots';
const STEP = process.argv[2] || 'all';
const out = [];

async function login(page) {
  await page.goto(BASE + '/auth/login'); await page.fill('#email', 'admina@audit.test'); await page.fill('#password', 'LabA@12345');
  await page.click('button[type=submit]'); await page.waitForURL(u => !u.toString().includes('/auth/'), { timeout: 15000 }); await page.waitForTimeout(1500);
}
async function settle(page) { try { await page.waitForLoadState('networkidle', { timeout: 6000 }); } catch {} await page.waitForTimeout(700); }
async function describeForm(page) {
  return page.evaluate(() => [...document.querySelectorAll('input,select,textarea,button')].filter(e => e.offsetParent).map(e => {
    const lab = e.id && document.querySelector(`label[for="${e.id}"]`);
    const opts = e.tagName === 'SELECT' ? [...e.options].map(o => o.text.trim()).slice(0, 12).join('|') : '';
    return `${e.tagName.toLowerCase()}${e.type ? '[' + e.type + ']' : ''} fc=${e.getAttribute('formcontrolname') || ''} name=${e.name || ''} id=${e.id || ''} ph=${e.placeholder || ''} txt=${(e.innerText || '').trim().slice(0, 30)} lbl=${lab ? lab.innerText.trim() : ''} ${opts ? 'opts=' + opts : ''}`;
  }));
}
async function step(page, name, fn, net) {
  net.length = 0; let err = null, info = null;
  try { info = await fn(); } catch (e) { err = e.message.split('\n')[0]; }
  await settle(page);
  const shot = `flow__${name}${process.env.ROW ? "_row" + process.env.ROW : ""}.png`;
  await page.screenshot({ path: path.join(SHOTS, shot), fullPage: true });
  const toast = await page.evaluate(() => [...document.querySelectorAll('.toast,.snackbar,mat-snack-bar-container,.alert,.swal2-popup,.notification,.error,.success,[role=alert]')].map(e => e.innerText.trim()).filter(Boolean).join(' || ').slice(0, 300));
  const r = { step: name, url: page.url().replace(BASE, ''), err, info, toast, network: [...net], screenshot: 'screenshots/' + shot };
  out.push(r); console.log(JSON.stringify(r, null, 1).slice(0, 2500));
  return r;
}

(async () => {
  const browser = await chromium.launch({ executablePath: 'C:/Users/ANKIT/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe' });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
  const page = await ctx.newPage();
  const net = [];
  page.on('dialog', d => { net.push('DIALOG ' + d.type() + ': ' + d.message().slice(0, 150)); d.accept(); });
  page.on('response', async r => {
    const m = r.request().method(); const u = r.url();
    if (u.includes('/api/') && m !== 'GET') { let b = ''; try { b = (await r.text()).slice(0, 250); } catch {} net.push(`${r.status()} ${m} ${u.replace(BASE, '')} :: req=${(r.request().postData() || '').slice(0, 250)} :: res=${b}`); }
    else if (u.includes('/api/') && r.status() >= 400) net.push(`${r.status()} GET ${u.replace(BASE, '')}`);
  });
  await login(page);

  if (STEP === 'describe' || STEP === 'all') {
    for (const u of ['/setup/category-heads/service-head', '/setup/pathology/test-entry', '/reception/patient-registration', '/cash-receipt/register-opt-ipd', '/pathology/scheduled-tests', '/pathology/test-report', '/pathology/registration', '/lab-setup', '/roles/add', '/inventory/manage']) {
      await page.goto(BASE + u); await settle(page);
      console.log('\n##### ' + u); console.log((await describeForm(page)).join('\n'));
    }
  }
  if (STEP === 'master') {
    await step(page, '01_service_head_add', async () => {
      await page.goto(BASE + '/setup/category-heads/service-head'); await settle(page);
      const sel = page.locator('#category');
      const opts = await sel.locator('option').allInnerTexts();
      const pick = opts.find(o => /PATHOLOGY/i.test(o)) || opts[1];
      await sel.selectOption({ label: pick });
      await page.getByPlaceholder('Enter service name').fill('AUDIT HAEMOGLOBIN');
      await page.locator('input[placeholder=".00"], input[type=number]').first().fill('150');
      await page.getByRole('button', { name: /Add/ }).first().click(); await page.waitForTimeout(800);
      const save = page.getByRole('button', { name: /^\s*Save/ });
      if (await save.count()) await save.first().click();
      return { categories: opts, picked: pick };
    }, net);
    await step(page, '02_test_category_add', async () => {
      await page.goto(BASE + '/setup/pathology/test-master'); await settle(page);
      await page.getByPlaceholder(/Enter category name/).fill('AUDIT HAEMATOLOGY');
      await page.getByRole('button', { name: /Save Category/ }).click();
    }, net);
    await step(page, '02b_duplicate_category', async () => {
      await page.getByPlaceholder(/Enter category name/).fill('AUDIT HAEMATOLOGY');
      await page.getByRole('button', { name: /Save Category/ }).click();
    }, net);
  }
  if (STEP === 'patient') {
    await step(page, '10_patient_register_empty_submit', async () => {
      await page.goto(BASE + '/reception/patient-registration'); await settle(page);
      await page.getByRole('button', { name: /Save Patient/ }).click();
    }, net);
    await step(page, '11_patient_register_valid', async () => {
      await page.goto(BASE + '/reception/patient-registration'); await settle(page);
      const f = await describeForm(page);
      await page.locator('input[formcontrolname=firstName]').fill('Uiflow');
      await page.locator('input[formcontrolname=lastName]').fill('Synthetic');
      await page.locator('input[formcontrolname=age]').fill('41');
      await page.locator('input[formcontrolname=contact]').fill('9000000055');
      await page.getByRole('button', { name: /Save Patient/ }).click();
      return f.slice(0, 25);
    }, net);
    await step(page, '12_patient_double_submit', async () => {
      await page.goto(BASE + '/reception/patient-registration'); await settle(page);
      await page.locator('input[formcontrolname=firstName]').fill('Doubleclick');
      await page.locator('input[formcontrolname=age]').fill('29');
      const b = page.getByRole('button', { name: /Save Patient/ });
      await Promise.all([b.click(), b.click({ force: true }).catch(() => {}), b.click({ force: true }).catch(() => {})]);
    }, net);
    await step(page, '13_patient_search', async () => {
      await page.goto(BASE + '/reception/search-patient'); await settle(page);
      const s = page.locator('input[type=text],input[type=search]').first();
      await s.fill('Uiflow'); await page.keyboard.press('Enter');
      return await page.evaluate(() => document.body.innerText.includes('Uiflow'));
    }, net);
  }
  if (STEP === "master2") {
    await step(page, "01_service_head_add", async () => {
      await page.goto(BASE + "/setup/category-heads/service-head"); await settle(page);
      await page.locator("#category").selectOption({ label: "PATHOLOGY" });
      await page.locator("#serviceName").fill("AUDIT HAEMOGLOBIN");
      await page.locator("#price").fill("150");
      await page.getByRole("button", { name: /^s*Adds*$/ }).click(); await page.waitForTimeout(1000);
      const btns = await page.locator("button:visible").allInnerTexts();
      const save = page.getByRole("button", { name: /Save/ });
      if (await save.count()) { await save.first().click(); }
      return btns.filter(b => b.trim()).slice(-8);
    }, net);
    await step(page, "03_test_entry_page", async () => {
      await page.goto(BASE + "/setup/pathology/test-entry"); await settle(page); await page.waitForTimeout(3000);
      return (await describeForm(page)).filter(x => !/fc= name= id= ph= txt=(Lab Settings|Setup|Patients|Tests|Appointments|Billing|Inventory|Analytics|Subscription|User Management|2|Admin A)/.test(x)).slice(0, 40);
    }, net);
    await step(page, "04_test_database_page", async () => {
      await page.goto(BASE + "/setup/pathology/test-database"); await settle(page);
      return (await describeForm(page)).filter(x => /fc=[a-z]|ph=[A-Za-z]|txt=(Add|New|Create|Save)/.test(x)).slice(0, 30);
    }, net);
  }
  if (STEP === "master3") {
    await step(page, "01_service_head_add", async () => {
      await page.goto(BASE + "/setup/category-heads/service-head"); await settle(page);
      await page.locator("#category").selectOption({ label: "PATHOLOGY" });
      await page.locator("#serviceName").fill("AUDIT HAEMOGLOBIN");
      await page.locator("#price").fill("150");
      await page.locator("button", { hasText: "Add" }).filter({ hasNotText: "Selected" }).last().click(); await page.waitForTimeout(1200);
      const btns = (await page.locator("button:visible").allInnerTexts()).map(b=>b.trim()).filter(Boolean);
      const save = page.locator("button:visible", { hasText: /Save/ });
      if (await save.count()) { await save.first().click(); await page.waitForTimeout(1500); }
      return btns.slice(-10);
    }, net);
    await step(page, "05_test_entry_single_form", async () => {
      await page.goto(BASE + "/setup/pathology/test-entry"); await settle(page);
      await page.getByText("Single parameter").click(); await settle(page); await page.waitForTimeout(1500);
      return (await describeForm(page)).filter(x => !/txt=(Lab Settings|Setup|Patients|Tests|Appointments|Billing|Inventory|Analytics|Subscription|User Management|2|Admin A)/.test(x)).slice(0, 60);
    }, net);
  }
  if (STEP === "clinical") {
    const pickAuto = async (sel, text) => { await page.locator(sel).click(); await page.locator(sel).fill(text); await page.waitForTimeout(1200);
      const opt = page.locator("mat-option, .dropdown-item, .autocomplete-item, li, .option, .suggestion").filter({ hasText: text }).first();
      if (await opt.count()) await opt.click(); else await page.keyboard.press("Enter"); await page.waitForTimeout(500); };
    await step(page, "06_test_definition_save", async () => {
      await page.goto(BASE + "/setup/pathology/test-entry"); await settle(page);
      await page.getByText("Single parameter").click(); await settle(page);
      await pickAuto("#shortName", "AUDIT HAEMOGLOBIN");
      await page.locator("#testName").fill("AUDIT HAEMOGLOBIN");
      await pickAuto("#category", "AUDIT HAEMATOLOGY");
      await page.locator("#inputType").selectOption({ label: "Numeric" });
      await page.locator("button[type=submit]", { hasText: "Save" }).click(); await page.waitForTimeout(2000);
    }, net);
    await step(page, "20_cash_receipt_search_patient", async () => {
      await page.goto(BASE + "/cash-receipt/register-opt-ipd"); await settle(page);
      await page.locator("input[formcontrolname=registrationNumber]").fill("5");
      await page.locator("button", { hasText: "Search" }).first().click(); await page.waitForTimeout(2000);
      return (await page.locator("body").innerText()).includes("Uiflow") ? "patient shown" : "patient not shown";
    }, net);
    await step(page, "21_cash_receipt_add_test_and_pay", async () => {
      await page.locator("select[formcontrolname=serviceCategory]").selectOption({ label: "LAB" }).catch(()=>{});
      await page.waitForTimeout(1500);
      const item = page.getByText("AUDIT HAEMOGLOBIN").first();
      const found = await item.count();
      if (found) { await item.dblclick(); await page.waitForTimeout(800); }
      const pay = page.locator("button", { hasText: /Pay Invoice/ });
      const label = await pay.innerText();
      await pay.click(); await page.waitForTimeout(3000);
      return { serviceVisible: !!found, payButton: label };
    }, net);
  }
  if (STEP === "sample") {
    await step(page, "22_sample_registration_save", async () => {
      await page.goto(BASE + "/pathology/registration?receiptNo=1&mode=OPD"); await settle(page); await page.waitForTimeout(2000);
      const btns = (await page.locator("button:visible").allInnerTexts()).map(b=>b.trim()).filter(Boolean).slice(-12);
      const save = page.locator("button:visible", { hasText: /Register|Save|Submit/ }).last();
      if (await save.count()) { await save.click(); await page.waitForTimeout(3000); }
      return btns;
    }, net);
    await step(page, "23_scheduled_tests", async () => {
      await page.goto(BASE + "/pathology/scheduled-tests"); await settle(page); await page.waitForTimeout(1500);
      return (await page.locator("body").innerText()).replace(/s+/g," ").slice(0, 900);
    }, net);
  }
  if (STEP === "result") {
    await step(page, "30_result_entry_page", async () => {
      await page.goto(BASE + "/pathology/test-report?receiptNo=1&autoLoad=true"); await settle(page); await page.waitForTimeout(2500);
      return (await describeForm(page)).filter(x => !/txt=(Lab Settings|Setup|Patients|Tests|Appointments|Billing|Inventory|Analytics|Subscription|User Management|2|3|Admin A)/.test(x)).slice(0, 50);
    }, net);
    await step(page, "31_result_save", async () => {
      const inputs = page.locator("table input[type=text]:visible, table input[type=number]:visible, input[placeholder*=esult]:visible");
      const n = await inputs.count();
      if (n) await inputs.first().fill("13.2");
      const save = page.locator("button:visible", { hasText: /Save/ }).first();
      const lbl = await save.innerText().catch(()=>"");
      await save.click(); await page.waitForTimeout(3000);
      return { resultInputs: n, saveButton: lbl, text: (await page.locator("body").innerText()).replace(/s+/g," ").slice(-600) };
    }, net);
  }
  if (STEP === "print") {
    await step(page, "40_all_reports_list", async () => {
      await page.goto(BASE + "/pathology/all-reports"); await settle(page); await page.waitForTimeout(1500);
      const rows = await page.locator("table tbody tr").allInnerTexts();
      const btns = (await page.locator("table tbody tr").first().locator("button, a").allInnerTexts().catch(()=>[])).map(x=>x.trim());
      const titles = await page.locator("table tbody tr").first().locator("button, a").evaluateAll(es => es.map(e => e.title || e.getAttribute("aria-label") || e.innerText.trim() || e.className)).catch(()=>[]);
      return { rows: rows.map(r => r.replace(/s+/g, " ").slice(0, 160)), titles };
    }, net);
    for (const [i, rx] of [[0, /print/i], [1, /pdf|download/i], [2, /view|eye/i]]) {
      await step(page, "41_report_action_" + i, async () => {
        await page.goto(BASE + "/pathology/all-reports"); await settle(page); await page.waitForTimeout(1200);
        const row = page.locator("table tbody tr").nth(process.env.ROW ? +process.env.ROW : 0);
        const cands = row.locator("button, a");
        const n = await cands.count(); let target = null;
        for (let k = 0; k < n; k++) { const c = cands.nth(k); const t = await c.evaluate(e => (e.title || "") + " " + (e.getAttribute("aria-label") || "") + " " + e.innerText + " " + e.className + " " + e.innerHTML.slice(0,120)); if (rx.test(t)) { target = c; break; } }
        if (!target) return "no matching action";
        const popupP = page.waitForEvent("popup", { timeout: 8000 }).catch(() => null);
        const dlP = page.waitForEvent("download", { timeout: 8000 }).catch(() => null);
        await page.evaluate(() => { window.print = () => { window.__printed = (window.__printed||0)+1; }; });
        await target.click();
        const [popup, dl] = await Promise.all([popupP, dlP]);
        const res = { printedInPage: await page.evaluate(() => window.__printed || 0) };
        if (dl) { const p = "E:/git/sarthak-lab/backend/audit/phase-1/screenshots/report_download_" + i + "_" + dl.suggestedFilename(); await dl.saveAs(p); res.download = p; }
        if (popup) { await popup.waitForLoadState().catch(()=>{}); await popup.waitForTimeout(1500); const txt = (await popup.locator("body").innerText().catch(()=>"")).replace(/s+/g," ");
          res.popupText = txt.slice(0, 1500); await popup.screenshot({ path: "E:/git/sarthak-lab/backend/audit/phase-1/screenshots/flow__42_report_popup_" + i + ".png", fullPage: true }).catch(()=>{}); }
        else { await page.waitForTimeout(1500); res.pageText = (await page.locator("body").innerText()).replace(/s+/g," ").slice(0, 1500); }
        return res;
      }, net);
    }
  }
  fs.writeFileSync(path.join(__dirname, `flow-${STEP}.json`), JSON.stringify(out, null, 2));
  await browser.close();
})();
