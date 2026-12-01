// Phase 1 audit — Playwright crawl of every routed page per role (isolated test env only).
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const BASE = 'http://localhost:4201';
const SHOTS = 'E:/git/sarthak-lab/backend/audit/phase-1/screenshots';

const COMMON = [
  '/dashboard', '/profile',
  '/reception/patient-registration', '/reception/search-patient', '/reception/patient', '/reception/test',
  '/appointments', '/appointments/new',
  '/billing',
  '/cash-receipt/register-opt-ipd', '/cash-receipt/register-opd-ipd', '/cash-receipt/group-creation', '/cash-receipt/head-setup', '/cash-receipt/receive-cash-old-session', '/cash-receipt/generate-report', '/cash-receipt/edit-record', '/cash-receipt/edit-history',
  '/pathology/dashboard', '/pathology/registration', '/pathology/register-test-opd', '/pathology/register-test-ipd', '/pathology/report-generation', '/pathology/generate-report', '/pathology/test-report', '/pathology/all-reports', '/pathology/all-ipd-reports', '/pathology/reports-records', '/pathology/print', '/pathology/scheduled-tests', '/pathology/registered-report', '/pathology/test-summary', '/pathology/my-subscription',
  '/setup/doctors/doctor-registration', '/setup/doctors/doctor-list', '/setup/prefixes', '/setup/category-heads', '/setup/category-heads/service-head', '/setup/counters', '/setup/lab-setup',
  '/setup/pathology/test-master', '/setup/pathology/reference-ranges', '/setup/pathology/test-database', '/setup/pathology/test-entry', '/setup/pathology/test-panels', '/setup/pathology/test-panels/new', '/setup/pathology/report-templates', '/setup/pathology/patient-test-entry', '/setup/pathology/report-generation', '/setup/pathology/report-history',
  '/lab-setup', '/lab-setup/template-setup',
  '/reporting/daily-cash-report', '/reporting/daily-cash-summary', '/reporting/daily-ipd-report', '/reporting/consolidated-ipd-report', '/reporting/monthly-ipd-report',
  '/inventory/manage', '/inventory/stock-expiry',
  '/roles/list', '/roles/add', '/roles/edit-history',
];
const SUPER = ['/super-admin/dashboard', '/super-admin/users', '/super-admin/users/create', '/super-admin/subscriptions', '/super-admin/plans'];
const PUBLIC = ['/auth/login', '/auth/lab-register', '/auth/register', '/auth/forgot-password', '/auth/reset-password', '/auth/create-password'];

const ROLES = [
  { key: 'superadmin', email: 'superadmin@audit.test', password: 'AuditSuper@123', urls: [...SUPER, '/dashboard', '/roles/list', '/pathology/all-reports', '/setup/pathology/test-master', '/reception/search-patient'] },
  { key: 'labadmin', email: 'admina@audit.test', password: 'LabA@12345', urls: [...COMMON, ...SUPER.slice(0, 2)] },
  { key: 'pathology-default', email: 'patho@audit.test', password: 'AuditPatho@456', urls: ['/dashboard', '/pathology/registration', '/reception/search-patient', '/pathology/all-reports'] },
];

const results = [];
const slug = (s) => s.replace(/^\//, '').replace(/[^a-z0-9]+/gi, '_') || 'root';

async function visit(page, role, url, collectors) {
  collectors.reset();
  const t0 = Date.now();
  let navErr = null;
  try { await page.goto(BASE + url, { waitUntil: 'domcontentloaded', timeout: 30000 }); } catch (e) { navErr = e.message; }
  try { await page.waitForLoadState('networkidle', { timeout: 8000 }); } catch {}
  await page.waitForTimeout(800);
  const final = page.url().replace(BASE, '');
  const info = await page.evaluate(() => {
    const txt = (document.body?.innerText || '').replace(/\s+/g, ' ');
    const h = document.querySelector('h1,h2,h3,.page-title,.title');
    return {
      heading: h ? h.innerText.trim().slice(0, 80) : '',
      buttons: document.querySelectorAll('button').length,
      inputs: document.querySelectorAll('input,select,textarea,mat-select').length,
      tables: document.querySelectorAll('table,mat-table').length,
      notFound: /page not found|404/i.test(txt.slice(0, 2000)),
      unauthorized: /unauthori[sz]ed|access denied/i.test(txt.slice(0, 2000)),
      empty: txt.trim().length < 40,
      scrollW: document.documentElement.scrollWidth, clientW: document.documentElement.clientWidth,
    };
  }).catch(() => ({}));
  const shot = `${role}__${slug(url)}.png`;
  await page.screenshot({ path: path.join(SHOTS, shot), fullPage: true }).catch(() => {});
  const r = {
    role, url, finalUrl: final, redirected: final.split('?')[0] !== url, ms: Date.now() - t0, navErr,
    consoleErrors: [...collectors.console], pageErrors: [...collectors.pageErr], apiFailures: [...collectors.api], screenshot: 'screenshots/' + shot, ...info,
  };
  results.push(r);
  console.log(`${role.padEnd(18)} ${url.padEnd(42)} -> ${final.padEnd(30)} cErr=${r.consoleErrors.length} pErr=${r.pageErrors.length} api4xx5xx=${r.apiFailures.length}${r.notFound ? ' NOTFOUND' : ''}${r.unauthorized ? ' UNAUTH' : ''}`);
}

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true });
  const browser = await chromium.launch({ executablePath: 'C:/Users/ANKIT/AppData/Local/ms-playwright/chromium-1243/chrome-win64/chrome.exe', headless: true });
  // Public pages
  {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const col = mkCollectors(page);
    for (const u of PUBLIC) await visit(page, 'public', u, col);
    // unauthenticated deep link
    await visit(page, 'public', '/pathology/all-reports', col);
    await visit(page, 'public', '/public/self-register/LAB00001', col);
    // invalid login via UI
    await page.goto(BASE + '/auth/login');
    await page.fill('#email', 'superadmin@audit.test'); await page.fill('#password', 'wrong-password');
    await page.click('button[type=submit]'); await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(SHOTS, 'public__login_invalid.png') });
    results.push({ role: 'public', url: '/auth/login (invalid creds)', finalUrl: page.url().replace(BASE, ''), text: (await page.innerText('body')).replace(/\s+/g, ' ').slice(0, 300), screenshot: 'screenshots/public__login_invalid.png' });
    // mobile viewport of login
    await page.setViewportSize({ width: 390, height: 844 }); await page.goto(BASE + '/auth/login'); await page.waitForTimeout(1000);
    await page.screenshot({ path: path.join(SHOTS, 'public__login_mobile.png'), fullPage: true });
    await ctx.close();
  }
  for (const role of ROLES) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await ctx.newPage();
    const col = mkCollectors(page);
    await page.goto(BASE + '/auth/login', { waitUntil: 'domcontentloaded' });
    await page.fill('#email', role.email); await page.fill('#password', role.password);
    await page.click('button[type=submit]');
    try { await page.waitForURL(u => !u.toString().includes('/auth/login'), { timeout: 15000 }); } catch {}
    await page.waitForTimeout(2500);
    const landed = page.url().replace(BASE, '');
    await page.screenshot({ path: path.join(SHOTS, `${role.key}__after_login.png`), fullPage: true });
    const storage = await page.evaluate(() => Object.keys(localStorage));
    results.push({ role: role.key, url: 'LOGIN', finalUrl: landed, storageKeys: storage, consoleErrors: [...col.console], apiFailures: [...col.api], screenshot: `screenshots/${role.key}__after_login.png` });
    console.log(`${role.key} login -> ${landed} storage=${storage.join(',')}`);
    for (const u of role.urls) await visit(page, role.key, u, col);
    // Mobile check of dashboard
    await page.setViewportSize({ width: 390, height: 844 });
    await visit(page, role.key + '-mobile', '/dashboard', col);
    // logout
    const lo = await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); return true; });
    await page.goto(BASE + '/dashboard'); await page.waitForTimeout(1500);
    results.push({ role: role.key, url: 'AFTER-LOGOUT /dashboard', finalUrl: page.url().replace(BASE, '') });
    await ctx.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(__dirname, 'ui-results.json'), JSON.stringify(results, null, 2));
  console.log('DONE', results.length);
})();

function mkCollectors(page) {
  const c = { console: [], pageErr: [], api: [] };
  page.on('console', m => { if (m.type() === 'error') c.console.push(m.text().slice(0, 300)); });
  page.on('pageerror', e => c.pageErr.push(String(e.message).slice(0, 300)));
  page.on('response', r => { const u = r.url(); if (u.includes('/api/') && r.status() >= 400) c.api.push(`${r.status()} ${r.request().method()} ${u.replace(BASE, '')}`); });
  page.on('requestfailed', r => { if (r.url().includes('/api/')) c.api.push(`FAILED ${r.request().method()} ${r.url().replace(BASE, '')} ${r.failure()?.errorText}`); });
  c.reset = () => { c.console.length = 0; c.pageErr.length = 0; c.api.length = 0; };
  return c;
}
