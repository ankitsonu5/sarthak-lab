// Lab dashboard redesign — functional + responsive browser test (synthetic data, isolated env).
// Usage: source audit/phase-2/harness/env.sh && PLAYWRIGHT_DIR=<dir> node audit/phase-2/harness/ui/dashboard-ui.js
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR, 'node_modules', 'playwright'));
const { api, login, suite, closeDb } = require('../lib');

const BASE = process.env.P2_BASE || 'http://localhost:3100';
const ROOT = path.resolve(__dirname, '../../../..');
const SHOTS = path.join(ROOT, 'audit', 'phase-2', 'screenshots', 'ui', 'after');
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
fs.mkdirSync(SHOTS, { recursive: true });
const S = suite('ui-dashboard');
const T = (id, title, fn) => S.t(id, { title, area: 'ui-dashboard' }, fn);
const settle = async (p, ms = 900) => { try { await p.waitForLoadState('networkidle', { timeout: 6000 }); } catch {} await p.waitForTimeout(ms); };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

async function uiLogin(page, email, pw) {
  await page.goto(BASE + '/auth/login'); await settle(page, 500);
  await page.fill('#email', email); await page.fill('#password', pw); await page.click('button[type=submit]');
  try { await page.waitForURL((u) => !u.toString().includes('/auth/login'), { timeout: 12000 }); } catch {}
  await settle(page, 1500);
}
const kpi = (page, label) => page.locator('.lis-kpi', { hasText: label }).locator('.lis-kpi-value').innerText();

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync(EXE) ? EXE : undefined });
  const tok = await login('admin-a@p2.test', 'LabA-Admin-Pass!1');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = []; page.on('pageerror', (e) => errs.push(e.message));
  const apiFail = []; page.on('response', (r) => { if (r.url().includes('/api/') && r.status() >= 500) apiFail.push(`${r.status()} ${r.url()}`); });
  await uiLogin(page, 'admin-a@p2.test', 'LabA-Admin-Pass!1');
  await page.goto(BASE + '/dashboard/pathology'); await settle(page, 1500);

  await T('UI-D-01', 'dashboard renders real figures that match the API (no demo values, no dummy calendar events)', async () => {
    const today = iso(new Date());
    const s = (await api('GET', `/api/dashboard/lab-summary?from=${today}&to=${today}`, { token: tok })).data;
    const pend = (await api('GET', '/api/pathology-reports?page=1&limit=1&verification=pending', { token: tok })).data.pagination.totalReports;
    const ui = { patients: await kpi(page, 'New patients'), regs: await kpi(page, 'Sample registrations'), pending: await kpi(page, 'Awaiting verification'), billed: await kpi(page, 'Billed') };
    const text = await page.locator('.lis-dash').innerText();
    const dummy = /Equipment Check|Lab Reports Due|Hospital Calendar|Math\.random/i.test(text);
    const ok = ui.patients === String(s.patients.inPeriod) && ui.regs === String(s.registrations.inPeriod) && ui.pending === String(pend)
      && ui.billed.replace(/[₹,]/g, '') === String(Math.round(s.revenue.billed)) && !dummy;
    await page.screenshot({ path: path.join(SHOTS, 'dashboard_desktop_1440.png'), fullPage: true });
    return { pass: ok, actual: `ui=${JSON.stringify(ui)} api={patients:${s.patients.inPeriod},regs:${s.registrations.inPeriod},pending:${pend},billed:${s.revenue.billed}} dummyText=${dummy}` };
  });

  await T('UI-D-02', 'period filter (7 days / 30 days / this month / custom dates / calendar day) reloads figures from the API', async () => {
    const seen = [];
    for (const label of ['7 days', '30 days', 'This month', 'Today']) {
      const resp = page.waitForResponse((r) => r.url().includes('/api/dashboard/lab-summary'), { timeout: 8000 });
      await page.locator('.lis-seg button', { hasText: label }).click();
      const r = await resp; seen.push(`${label}:${new URL(r.url()).search}`);
      await settle(page, 300);
    }
    const resp = page.waitForResponse((r) => r.url().includes('/api/dashboard/lab-summary'), { timeout: 8000 });
    await page.locator('.lis-cal-day:not([disabled])').first().click();
    const r = await resp; seen.push(`calendar:${new URL(r.url()).search}`);
    const active = await page.locator('.lis-seg button.on').count();
    return { pass: seen.length === 5 && seen[4].includes('from=') && active === 0, actual: seen.join(' | ') + ` segActiveAfterCustom=${active}` };
  });

  const LINKS = [['New patient', '/reception/patient-registration'], ['Bill tests', '/cash-receipt/register-opt-ipd'], ['Sample registration', '/pathology/registration'],
    ['Enter results', '/pathology/test-report'], ['Verify reports', '/pathology-module/report-verification'], ['All invoices', '/cash-receipt/edit-record'],
    ['Search patients', '/reception/search-patient'], ['Daily cash report', '/reporting/daily-cash-report'], ['Cash summary', '/reporting/daily-cash-summary'],
    ['Test summary', '/pathology/test-summary'], ['All reports', '/pathology/all-reports'], ['Report records', '/pathology/reports-records'], ['Edit history', '/cash-receipt/edit-history']];
  await T('UI-D-03', 'every quick action, KPI tile and report shortcut opens its page (no unauthorized / not found / page errors)', async () => {
    const bad = [];
    for (const [text, url] of LINKS) {
      await page.goto(BASE + '/dashboard/pathology'); await settle(page, 600);
      const e0 = errs.length;
      await page.locator('.lis-dash a', { hasText: text }).first().click();
      await settle(page, 700);
      const now = page.url().replace(BASE, '').split('?')[0];
      const body = (await page.locator('body').innerText()).slice(0, 1500);
      if (!now.startsWith(url) || /unauthori[sz]ed|page not found/i.test(body) || errs.length > e0) bad.push(`${text}->${now}`);
    }
    await page.goto(BASE + '/dashboard/pathology'); await settle(page, 600);
    for (const label of ['New patients', 'Sample registrations', 'Awaiting verification', 'Reports verified', 'Billed']) {
      await page.locator('.lis-kpi', { hasText: label }).click(); await settle(page, 500);
      if (/unauthori[sz]ed/i.test(page.url())) bad.push(`kpi ${label}`);
      await page.goto(BASE + '/dashboard/pathology'); await settle(page, 500);
    }
    return { pass: bad.length === 0, actual: `${LINKS.length} links + 5 KPI tiles; failures=${bad.join(', ') || 'none'}` };
  });

  await T('UI-D-04', 'verification queue link opens the list pre-filtered to "Pending verification"', async () => {
    await page.goto(BASE + '/pathology-module/report-verification'); await settle(page, 1200);
    const sel = await page.locator('[data-testid=status-filter]').inputValue();
    const statuses = await page.locator('.status-badge').allInnerTexts();
    return { pass: sel === 'pending' && statuses.length > 0 && statuses.every((s) => /pending/i.test(s)), actual: `filter=${sel} rows=${statuses.length} allPending=${statuses.every((s) => /pending/i.test(s))}` };
  });

  await T('UI-D-05', 'pathology-only lab: no hospital terminology in dashboard or navigation ("Sample Collection" instead of "Appointments / ...")', async () => {
    await page.goto(BASE + '/dashboard/pathology'); await settle(page, 800);
    const nav = await page.locator('.sidebar-container').innerText();
    const dash = await page.locator('.lis-dash').innerText();
    return { pass: /Sample Collection/.test(nav) && !/Appointments|Hospital|OPD/i.test(nav + dash), actual: `navSampleCollection=${/Sample Collection/.test(nav)} hospitalTerms=${/Appointments|Hospital|OPD/i.test(nav + dash)}` };
  });
  await ctx.close();

  await T('UI-D-06', 'technician: dashboard loads, no "Verify reports" action (cannot verify)', async () => {
    const c = await browser.newContext({ viewport: { width: 1440, height: 900 } }); const p = await c.newPage();
    await uiLogin(p, 'tech-a@p2.test', 'Tech-A-Pass!123'); await p.goto(BASE + '/dashboard/pathology'); await settle(p, 1200);
    const verify = await p.locator('[data-testid=qa-verify]').count(); const kpis = await p.locator('.lis-kpi').count();
    await c.close();
    return { pass: verify === 0 && kpis === 5, actual: `verifyButton=${verify} kpis=${kpis}` };
  });

  await T('UI-D-07', 'responsive: no horizontal overflow at 1920, 1280, 1024 (tablet), 820, 390 (phone); screenshots saved', async () => {
    const out = [];
    for (const [w, h] of [[1920, 1080], [1280, 800], [1024, 768], [820, 1180], [390, 844]]) {
      const c = await browser.newContext({ viewport: { width: w, height: h } }); const p = await c.newPage();
      await uiLogin(p, 'admin-a@p2.test', 'LabA-Admin-Pass!1'); await p.goto(BASE + '/dashboard/pathology'); await settle(p, 1500);
      const ov = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth); // page-level (tables may scroll inside their card)
      const kpiVisible = await p.locator('.lis-kpi').first().isVisible();
      await p.screenshot({ path: path.join(SHOTS, `dashboard_${w}.png`), fullPage: true });
      out.push({ w, overflow: ov, kpiVisible });
      await c.close();
    }
    return { pass: out.every((o) => o.overflow <= 1 && o.kpiVisible), actual: JSON.stringify(out) };
  });

  await T('UI-D-08', 'no page errors and no 5xx API responses during the dashboard tests', async () => ({ pass: errs.length === 0 && apiFail.length === 0, actual: `pageErrors=${errs.length} ${errs.slice(0, 2).join(' | ')} api5xx=${apiFail.join(', ') || 0}` }));

  S.save();
  await browser.close();
  await closeDb();
})().catch(async (e) => { console.error(e); process.exit(1); });
