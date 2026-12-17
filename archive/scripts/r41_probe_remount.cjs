const { chromium } = require('/home/user/NEXUS/application/frontend/node_modules/playwright');
(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push('PAGEERR ' + String(e).slice(0, 260)));
  page.on('console', (m) => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 200)); });
  const dbg = () => page.evaluate(() => window.__NEXUS_LA_DEBUG ? { scene: window.__NEXUS_LA_DEBUG.scene, running: window.__NEXUS_LA_DEBUG.running, frames: window.__NEXUS_LA_DEBUG.frames, enabled: window.__NEXUS_LA_DEBUG.enabled } : null);
  await page.goto('http://127.0.0.1:4173/#home', { waitUntil: 'domcontentloaded', timeout: 15000 });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  await page.waitForTimeout(1500);
  console.log('initial:', JSON.stringify(await dbg()));
  // LA8 flow
  await page.click('[data-testid="la-object-sun"]');
  await page.waitForTimeout(600);
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForSelector('[data-testid="living-art-canvas"]', { timeout: 10000 });
  for (const ms of [300, 800, 1500, 2500]) {
    await page.waitForTimeout(ms === 300 ? 300 : ms - (ms === 800 ? 300 : ms === 1500 ? 800 : 1500));
    console.log('after reload +' + ms + ':', JSON.stringify(await dbg()));
  }
  console.log('errors so far:', errs.length, errs.slice(0, 3));
  // LA9 flow
  await page.goto('http://127.0.0.1:4173/#downloads', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(1200);
  console.log('downloads: stage count', await page.locator('[data-testid="living-art-stage"]').count(), 'dbg null?', (await dbg()) === null);
  await page.goto('http://127.0.0.1:4173/#home', { waitUntil: 'domcontentloaded' });
  for (const ms of [400, 1000, 2000]) {
    await page.waitForTimeout(ms === 400 ? 400 : ms === 1000 ? 600 : 1000);
    console.log('remount +' + ms + ':', JSON.stringify(await dbg()));
  }
  console.log('all errors:', errs.length); errs.slice(0, 6).forEach(e => console.log(' ', e));
  await browser.close();
})().catch(e => { console.log('CRASH', String(e).split('\n')[0]); process.exit(1); });
