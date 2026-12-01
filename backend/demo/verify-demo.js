// Verifies the DEMO environment end to end in a real browser and saves a report PDF.
// Usage: PLAYWRIGHT_DIR=<dir> node backend/demo/verify-demo.js
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR, 'node_modules', 'playwright'));
const B = 'http://localhost:3200';
const OUT = path.join(__dirname, 'evidence'); fs.mkdirSync(OUT, { recursive: true });
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const res = []; const log = (id, pass, actual) => { res.push({ id, pass, actual }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} :: ${actual}`); };
const settle = async (p, ms = 1200) => { try { await p.waitForLoadState('networkidle', { timeout: 8000 }); } catch {} await p.waitForTimeout(ms); };

(async () => {
  const br = await chromium.launch({ executablePath: fs.existsSync(EXE) ? EXE : undefined });
  async function session(email, pw) {
    const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
    const errs = []; p.on('pageerror', (e) => errs.push(e.message));
    const api5 = []; p.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) api5.push(r.status() + ' ' + r.url().replace(B, '')); });
    await p.goto(B + '/auth/login'); await settle(p, 500);
    await p.fill('#email', email); await p.fill('#password', pw); await p.click('button[type=submit]');
    try { await p.waitForURL((u) => !u.toString().includes('/auth/login'), { timeout: 15000 }); } catch {}
    await settle(p); return { ctx, p, errs, api5 };
  }
  const A = await session('admin@demo-lab.test', 'Demo-Lab-Admin!2026');
  log('DEMO-01 LabAdmin login', !A.p.url().includes('/auth/login'), A.p.url().replace(B, ''));
  await A.p.goto(B + '/dashboard/pathology'); await settle(A.p, 2000);
  await A.p.locator('.lis-seg button', { hasText: '30 days' }).click(); await settle(A.p, 1500);
  const k = await A.p.locator('.lis-kpi-value').allInnerTexts();
  await A.p.screenshot({ path: path.join(OUT, 'demo_dashboard_30days.png'), fullPage: true });
  log('DEMO-02 dashboard shows 30 days of real data', k.length === 5 && k.every((v) => v !== '–') && Number(k[1]) > 20, JSON.stringify(k));

  const pages = ['/reception/search-patient', '/reception/patient-registration', '/cash-receipt/register-opt-ipd', '/cash-receipt/edit-record', '/pathology/registration', '/pathology/scheduled-tests',
    '/pathology/test-report', '/pathology/all-reports', '/pathology-module/report-verification', '/pathology/reports-records', '/pathology/test-summary', '/setup/pathology/test-master',
    '/setup/doctors/doctor-list', '/inventory/manage', '/inventory/stock-expiry', '/reporting/daily-cash-report', '/reporting/daily-cash-summary', '/roles/list', '/lab-setup', '/pathology/my-subscription'];
  const bad = [];
  for (const u of pages) {
    await A.p.goto(B + u); await settle(A.p, 900);
    const t = (await A.p.locator('body').innerText()).slice(0, 2000);
    if (/page not found|unauthori[sz]ed/i.test(t) || A.p.url().includes('/auth/login')) bad.push(u);
    await A.p.screenshot({ path: path.join(OUT, `demo_${u.replace(/\W+/g, '_')}.png`) });
  }
  log('DEMO-03 all modules open with data (20 pages)', bad.length === 0, bad.join(', ') || 'all ok');

  await A.p.goto(B + '/pathology/all-reports'); await settle(A.p, 1500);
  const rows = await A.p.locator('.reports-table tbody tr').count();
  const verifiedRows = await A.p.locator('.status-badge.verified').count();
  log('DEMO-04 All Reports lists demo reports with verification status', rows >= 20 && verifiedRows > 0, `rows=${rows} verified=${verifiedRows}`);
  await A.p.fill('.filters-row .search-field:first-child input', 'Priya'); await settle(A.p, 1200);
  const filtered = await A.p.locator('.reports-table tbody tr').count();
  log('DEMO-05 search filter works', filtered >= 1 && filtered < rows, `rows after "Priya" search=${filtered}`);
  await A.p.fill('.filters-row .search-field:first-child input', ''); await settle(A.p, 1200);

  // print a verified report and save it as PDF
  const vRow = A.p.locator('.reports-table tbody tr', { has: A.p.locator('.status-badge.verified') }).first();
  await A.p.evaluate(() => { window.print = () => {}; });
  await vRow.locator('button', { hasText: 'Print' }).click(); await settle(A.p, 3500);
  const printText = await A.p.locator('#pathology-report-print').innerText().catch(() => '');
  await A.p.emulateMedia({ media: 'print' });
  await A.p.pdf({ path: path.join(OUT, 'DEMO_verified_report.pdf'), format: 'A4', printBackground: true });
  await A.p.emulateMedia({ media: 'screen' });
  log('DEMO-06 verified report prints with verifier + DEMO disclaimer; PDF saved', /Verified by/i.test(printText) && /DEMO – NOT FOR CLINICAL USE/.test(printText) && !/PRELIMINARY/.test(printText),
    `verifiedBy=${/Verified by/i.test(printText)} demoLabel=${/DEMO – NOT FOR CLINICAL USE/.test(printText)} pdf=demo/evidence/DEMO_verified_report.pdf`);

  await A.p.goto(B + '/pathology-module/report-verification'); await settle(A.p, 1500);
  const pend = await A.p.locator('.status-badge.pending').count();
  log('DEMO-07 verification queue has pending reports', pend >= 1, `pending rows=${pend}`);
  log('DEMO-08 no page errors / 5xx for LabAdmin', A.errs.length === 0 && A.api5.length === 0, `pageErrors=${A.errs.length} ${A.errs[0] || ''} api5xx=${A.api5.join(',') || 0}`);
  await A.ctx.close();

  const PA = await session('pathologist@demo-lab.test', 'Demo-Staff-Pass!2026');
  await PA.p.goto(B + '/pathology-module/report-verification'); await settle(PA.p, 1500);
  const btn = await PA.p.locator('[data-testid=verify-btn]').count();
  log('DEMO-09 pathologist sees Verify on pending reports', btn >= 1, `verifyButtons=${btn}`);
  await PA.ctx.close();
  const RC = await session('reception@demo-lab.test', 'Demo-Staff-Pass!2026');
  await RC.p.goto(B + '/pathology/all-reports'); await settle(RC.p, 1500);
  log('DEMO-10 receptionist cannot verify', (await RC.p.locator('[data-testid=verify-btn]').count()) === 0, 'no Verify buttons');
  await RC.ctx.close();
  await br.close();
  fs.writeFileSync(path.join(OUT, 'results-demo.json'), JSON.stringify(res, null, 1));
  console.log(`\nDEMO verification: ${res.filter((r) => r.pass).length}/${res.length} PASS`);
})().catch((e) => { console.error(e); process.exit(1); });
