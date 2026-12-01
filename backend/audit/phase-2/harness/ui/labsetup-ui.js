// Lab Setup redesign — browser test of all 7 steps, uploads, validation, save and live preview.
// Usage: P2_BASE=http://localhost:3200 LS_EMAIL=.. LS_PW=.. PLAYWRIGHT_DIR=<dir> node audit/phase-2/harness/ui/labsetup-ui.js
const path = require('path');
const fs = require('fs');
const { chromium } = require(path.join(process.env.PLAYWRIGHT_DIR, 'node_modules', 'playwright'));
const B = process.env.P2_BASE || 'http://localhost:3200';
const ROOT = path.resolve(__dirname, '../../../..');
const OUT = path.join(ROOT, 'audit', 'phase-2', 'screenshots', 'ui', 'after'); fs.mkdirSync(OUT, { recursive: true });
const EVID = path.join(ROOT, 'audit', 'phase-2', 'evidence');
const EXE = path.join(process.env.LOCALAPPDATA, 'ms-playwright', 'chromium-1243', 'chrome-win64', 'chrome.exe');
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAMklEQVR42mNkoBAwUqifYdQAhmEYBqP/Yf4zMDAwMDIwMPynxABGqgMYRg0YNYBhGIYBAKZsBBH0d9mKAAAAAElFTkSuQmCC', 'base64');
const res = []; const log = (id, pass, actual) => { res.push({ id, status: pass ? 'PASS' : 'FAIL', actual }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${id} :: ${actual}`); };
const settle = async (p, ms = 800) => { try { await p.waitForLoadState('networkidle', { timeout: 6000 }); } catch {} await p.waitForTimeout(ms); };

(async () => {
  const br = await chromium.launch({ executablePath: fs.existsSync(EXE) ? EXE : undefined });
  const ctx = await br.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(B + '/auth/login'); await settle(p, 400);
  await p.fill('#email', process.env.LS_EMAIL || 'admin@demo-lab.test'); await p.fill('#password', process.env.LS_PW || 'Demo-Lab-Admin!2026'); await p.click('button[type=submit]');
  await p.waitForURL((u) => !u.toString().includes('/auth/login'), { timeout: 15000 }).catch(() => {}); await settle(p);
  await p.goto(B + '/lab-setup'); await settle(p, 1500);
  const origName = await p.locator('input[formcontrolname=labName]').inputValue();

  const steps = await p.locator('.ls-step').count();
  const crumbs = await p.locator('.ls-crumbs').innerText().catch(() => '');
  const banner = await p.locator('.lab-header').count();
  log('LS-01 compact header with breadcrumbs, 7-step stepper, no gradient banner', steps === 7 && /Lab Setup/.test(crumbs) && banner === 0, `steps=${steps} crumbs="${crumbs.replace(/\s+/g, ' ')}" oldBanner=${banner}`);

  await p.fill('input[formcontrolname=labName]', 'Preview Check Lab');
  const prev = await p.locator('[data-testid=a4-name]').innerText();
  log('LS-02 A4 preview updates instantly while typing', /PREVIEW CHECK LAB/i.test(prev), `preview="${prev}"`);
  await p.fill('input[formcontrolname=labName]', origName);

  await p.fill('input[formcontrolname=email]', 'not-an-email'); await p.locator('input[formcontrolname=email]').blur();
  await p.click('[data-testid=ls-next]'); await p.waitForTimeout(300);
  const stillBasic = await p.locator('.ls-step.active [data-step=basic]').count();
  const emailErr = await p.locator('.ferr', { hasText: 'valid email' }).count();
  log('LS-03 validation: invalid email shows message and blocks Next', stillBasic === 1 && emailErr === 1, `stayedOnBasic=${stillBasic === 1} message=${emailErr === 1}`);
  await p.fill('input[formcontrolname=email]', 'lab@demo-lab.test');

  const visited = [];
  for (let i = 0; i < 6; i++) {
    await p.click('[data-testid=ls-next]'); await p.waitForTimeout(350);
    const key = await p.locator('.ls-step.active button').getAttribute('data-step'); visited.push(key);
    await p.screenshot({ path: path.join(OUT, `labsetup_step_${i + 2}_${key}.png`), fullPage: true });
  }
  const done = await p.locator('.ls-step.done').count();
  log('LS-04 Next walks all 7 steps; completed steps marked, active highlighted', visited.join(',') === 'branding,numbering,notes,layout,roles,preview' && done >= 5, `visited=${visited.join(',')} doneSteps=${done}`);
  await p.click('[data-testid=ls-back]'); await p.waitForTimeout(300);
  const back = await p.locator('.ls-step.active button').getAttribute('data-step');
  log('LS-05 Back goes to the previous step', back === 'roles', `after Back: ${back}`);

  await p.click('[data-step=branding]'); await p.waitForTimeout(400);
  await p.screenshot({ path: path.join(OUT, 'labsetup_branding_empty.png'), fullPage: true });
  await p.locator('[data-upload=logoDataUrl] input[type=file]').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: PNG }); await p.waitForTimeout(500);
  const thumb = await p.locator('[data-upload=logoDataUrl] .ls-thumb img').count();
  const a4logo = await p.locator('.ls-a4 .a4-logo img').count();
  log('LS-06 upload via browse: thumbnail + logo in A4 preview', thumb === 1 && a4logo >= 1, `thumb=${thumb} previewLogo=${a4logo}`);
  await p.evaluate((b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer(); dt.items.add(new File([arr], 'sign.png', { type: 'image/png' }));
    document.querySelector('[data-upload=signatureDataUrl]').dispatchEvent(new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true }));
  }, PNG.toString('base64')); await p.waitForTimeout(500);
  const sig = await p.locator('[data-upload=signatureDataUrl] .ls-thumb img').count(); const a4sig = await p.locator('.ls-a4 .a4-sign img').count();
  log('LS-07 drag-and-drop upload: signature thumbnail + signature placed in preview', sig === 1 && a4sig === 1, `thumb=${sig} previewSign=${a4sig}`);
  await p.locator('[data-upload=sideLogoDataUrl] input[type=file]').setInputFiles({ name: 'evil.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg/>') }); await p.waitForTimeout(300);
  const rej = await p.locator('.ferr', { hasText: 'PNG' }).count(); const sideThumb = await p.locator('[data-upload=sideLogoDataUrl] .ls-thumb').count();
  log('LS-08 non-raster file rejected with a message', rej === 1 && sideThumb === 0, `message=${rej} stored=${sideThumb}`);
  await p.locator('[data-upload=signatureDataUrl] button', { hasText: 'Remove' }).click(); await p.waitForTimeout(300);
  log('LS-09 Remove clears the image and the preview', (await p.locator('.ls-a4 .a4-sign img').count()) === 0, 'signature removed');
  await p.screenshot({ path: path.join(OUT, 'labsetup_branding_filled.png'), fullPage: true });

  await p.click('[data-testid=ls-save]'); await p.waitForTimeout(2000);
  const status = await p.locator('[data-testid=ls-status]').innerText().catch(() => '');
  await p.reload(); await settle(p, 1500); await p.click('[data-step=branding]'); await p.waitForTimeout(400);
  const persisted = await p.locator('[data-upload=logoDataUrl] .ls-thumb img').count();
  log('LS-10 Save shows confirmation; logo persists after reload (existing API)', /Changes saved/.test(status) && persisted === 1, `status="${status.trim()}" logoAfterReload=${persisted}`);
  await p.locator('[data-upload=logoDataUrl] button', { hasText: 'Remove' }).click(); await p.click('[data-testid=ls-save]'); await p.waitForTimeout(1500); // restore

  for (const [w, h] of [[1024, 768], [390, 844]]) {
    await p.setViewportSize({ width: w, height: h }); await p.goto(B + '/lab-setup'); await settle(p, 1200);
    const ov = await p.evaluate(() => Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - window.innerWidth);
    await p.screenshot({ path: path.join(OUT, `labsetup_${w}.png`), fullPage: true });
    log(`LS-11 responsive ${w}px: no horizontal overflow`, ov <= 1, `overflow=${ov}px`);
  }
  log('LS-12 no page errors', errs.length === 0, `pageErrors=${errs.length} ${errs[0] || ''}`);
  fs.writeFileSync(path.join(EVID, 'results-ui-labsetup.json'), JSON.stringify({ suite: 'ui-labsetup', results: res }, null, 1));
  console.log(`\n[ui-labsetup] ${res.filter((r) => r.status === 'PASS').length}/${res.length} PASS`);
  await br.close();
})().catch((e) => { console.error(e); process.exit(1); });
