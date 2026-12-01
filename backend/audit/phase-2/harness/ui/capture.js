// Before/after UI screenshots of the key pages (desktop 1440x900 + mobile 390x844).
// Usage: source audit/phase-2/harness/env.sh && PLAYWRIGHT_DIR=<dir> node audit/phase-2/harness/ui/capture.js <prefix>
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR, 'node_modules', 'playwright'));

const BASE = process.env.P2_BASE || 'http://localhost:3100';
const ROOT = path.resolve(__dirname, '../../../..');
const PREFIX = process.argv[2] || 'before';
const OUT = path.join(ROOT, 'audit', 'phase-2', 'screenshots', 'ui', PREFIX);
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
fs.mkdirSync(OUT, { recursive: true });

const PAGES = [
  ['dashboard', '/dashboard'], ['patient_registration', '/reception/patient-registration'], ['search_patient', '/reception/search-patient'],
  ['cash_receipt', '/cash-receipt/register-opt-ipd'], ['sample_registration', '/pathology/registration'], ['scheduled_tests', '/pathology/scheduled-tests'],
  ['result_entry', '/pathology/test-report'], ['all_reports', '/pathology/all-reports'], ['test_master', '/setup/pathology/test-master'],
  ['lab_setup', '/lab-setup'], ['inventory', '/inventory/manage'], ['daily_cash_report', '/reporting/daily-cash-report'], ['roles', '/roles/list'],
  ['subscription', '/pathology/my-subscription'],
];
const settle = async (p, ms = 900) => { try { await p.waitForLoadState('networkidle', { timeout: 6000 }); } catch {} await p.waitForTimeout(ms); };

(async () => {
  const browser = await chromium.launch({ executablePath: fs.existsSync(EXE) ? EXE : undefined });
  const shots = [];
  for (const vp of [{ key: 'desktop', width: 1440, height: 900 }, { key: 'mobile', width: 390, height: 844 }]) {
    const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height } });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(e.message));
    await page.goto(BASE + '/auth/login'); await settle(page);
    await page.screenshot({ path: path.join(OUT, `${vp.key}__login.png`) }); shots.push(`${vp.key}__login`);
    await page.fill('#email', 'admin-a@p2.test'); await page.fill('#password', 'LabA-Admin-Pass!1'); await page.click('button[type=submit]');
    try { await page.waitForURL((u) => !u.toString().includes('/auth/login'), { timeout: 12000 }); } catch {}
    await settle(page, 1500);
    const list = vp.key === 'desktop' ? PAGES : PAGES.filter(([k]) => ['dashboard', 'patient_registration', 'all_reports', 'result_entry', 'cash_receipt'].includes(k));
    for (const [k, u] of list) {
      await page.goto(BASE + u, { waitUntil: 'domcontentloaded' }).catch(() => {}); await settle(page);
      await page.screenshot({ path: path.join(OUT, `${vp.key}__${k}.png`), fullPage: vp.key === 'desktop' }).catch(() => {});
      shots.push(`${vp.key}__${k}`);
    }
    // overflow check on mobile: horizontal scroll means the layout is not responsive
    if (vp.key === 'mobile') {
      const ov = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth).catch(() => null);
      console.log(`mobile horizontal overflow on last page: ${ov}px`);
    }
    console.log(`${vp.key}: ${list.length + 1} screenshots, page errors=${errs.length}`);
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify({ prefix: PREFIX, at: new Date().toISOString(), shots }, null, 1));
})().catch((e) => { console.error(e); process.exit(1); });
