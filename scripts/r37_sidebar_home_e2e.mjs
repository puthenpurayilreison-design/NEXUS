/**
 * r37 SIDEBAR HOME + NEXUS LIVE-in-OTHER E2E — real rendered app (Playwright).
 * Verifies the exact user requirements:
 *  1. HOME is the very first nav item, top of sidebar, navigates to the
 *     existing Home Command Center (no duplicated module).
 *  2. NEXUS LIVE is NOT in the main sidebar anymore; OTHER contains exactly
 *     [NEXUS LIVE, TEMP MAIL, TEMP NUMBER, QR STUDIO, DOWNLOAD MANAGER].
 *  3. Main groups/order unchanged (AI, ANALYZER | MEDIA | CONVERTER,
 *     COMPRESSOR, PDF | VAULT, CLEANER, SETTINGS).
 *  4. Active highlighting works inside OTHER (aria-current).
 *  5. Navigating to an OTHER module auto-reveals the section (hash deep link).
 *  6. Collapse/expand + persistence across reload.
 */
import { createRequire } from 'node:module';
const require = createRequire('/home/user/NEXUS/application/frontend/package.json');
const { chromium } = require('playwright');

const BASE = process.env.NEXUS_E2E_BASE || 'http://127.0.0.1:4173';
const SHOT_DIR = '/home/user/NEXUS/documentation/screenshots';

let page = null;
const results = [];
const record = (name, ok, extra = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
};

async function navIds() {
  return page.$$eval('button[data-nav-item]', (els) =>
    els.map((e) => e.getAttribute('data-module-id'))
  );
}
async function navItemIdsInOther() {
  return page.$$eval('#nav-altro-items button[data-nav-item]', (els) =>
    els.map((e) => e.getAttribute('data-module-id'))
  );
}
async function altroExpanded() {
  return page.$eval('[data-testid="nav-altro-toggle"]', (e) => e.getAttribute('aria-expanded') === 'true');
}
async function breadcrumbText() {
  return page.$eval('[data-testid="topbar-module-breadcrumb"]', (e) => e.innerText).catch(() => '');
}

const run = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(20000);

  // 1) boot on HOME
  await page.goto(BASE + '/#home', { waitUntil: 'networkidle' });
  await page.waitForSelector('nav[aria-label="Primary Module Navigation"]');
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(800);

  // normalize: restore OTHER closed from any previous persisted run
  if (await altroExpanded()) {
    await page.click('[data-testid="nav-altro-toggle"]');
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
    await page.waitForTimeout(800);
  }

  // 2) HOME position: absolute first nav item
  const ids = await navIds();
  record('HOME è il primo item di navigazione', ids[0] === 'home', JSON.stringify(ids.slice(0, 3)));
  const homeBox = await page.$eval('[data-testid="nav-home"]', (e) => e.offsetTop);
  const aiBox = await page.$eval('[data-module-id="ai"]', (e) => e.offsetTop);
  record('HOME posizionata sopra ogni categoria (offsetTop < primo gruppo)', homeBox < aiBox, `home=${homeBox} ai=${aiBox}`);
  record('HOME sotto il brand header (presente nel nav, non duplicata)', ids.filter((i) => i === 'home').length === 1);

  // 3) HOME active state + navigation to the existing Command Center
  const homeActive = await page.$eval('[data-testid="nav-home"]', (e) => e.getAttribute('aria-current') === 'page');
  record('HOME evidenziata come attiva su #home', homeActive);
  const bc = await breadcrumbText();
  record('Breadcrumb mostra HOME', bc.toUpperCase().includes('HOME'), bc.slice(0, 40));
  await page.waitForSelector('text=NEXUS Command Center', { timeout: 8000 }).catch(() => null);
  record('Home Command Center renderizzato (modulo esistente, non duplicato)', Boolean(await page.$('text=NEXUS Command Center')));

  // 4) NEXUS LIVE absent from main sidebar while OTHER is closed
  record('OTHER chiusa: NEXUS LIVE assente dal main', !(await page.$('[data-module-id="live"]')));
  record('OTHER chiusa: 9 moduli main + HOME (10 totali)', ids.length === 10, JSON.stringify(ids));

  // 5) main groups order unchanged
  const expectedMain = ['home','ai','analyzer','media','converter','compressor','images-pdf','vault','cleaner','settings'];
  record('Ordine main sidebar invariato (r37 requirement 4)', JSON.stringify(ids) === JSON.stringify(expectedMain), JSON.stringify(ids));

  // 6) expand OTHER → exact content order
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(600);
  const otherIds = await navItemIdsInOther();
  record('OTHER contiene ESATTAMENTE [NEXUS LIVE, TEMP MAIL, TEMP NUMBER, QR STUDIO, DOWNLOAD MANAGER]',
    JSON.stringify(otherIds) === JSON.stringify(['live','tempmail','tempnumber','qr','downloads']), JSON.stringify(otherIds));
  await page.screenshot({ path: SHOT_DIR + '/r37-sidebar-home-other.png', fullPage: false });

  // 7) navigate to NEXUS LIVE from OTHER + active highlighting
  await page.click('[data-module-id="live"]');
  await page.waitForFunction(() => document.querySelector('[data-module-id="live"]')?.getAttribute('aria-current') === 'page', null, { timeout: 15000 });
  record('NEXUS LIVE naviga e resta evidenziato (aria-current)', true);
  const liveMounted = await page
    .waitForSelector('[data-testid="nexus-live-header"]', { timeout: 12000 })
    .then(() => true)
    .catch(() => false);
  record('NEXUS LIVE renderizza (modulo funzionante)', liveMounted);

  // 8) auto-reveal: close OTHER while on live… then deep-link back in (fresh load)
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(600);
  record('OTHER richiudibile con LIVE attivo', !(await altroExpanded()));
  await page.evaluate(() => { window.location.hash = '#live'; });
  // real-user beat: let the hashchange handler reveal the section + persist
  await page.waitForTimeout(900);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(1000);
  record('Deep-link #live → OTHER auto-aperta al mount (r37 requirement 6)', await altroExpanded());
  record('NEXUS LIVE attivo dopo deep-link', await page.$eval('[data-module-id="live"]', (e) => e.getAttribute('aria-current') === 'page').catch(() => false));

  // 9) persistence across reload (open state)
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(1000);
  record('Stato aperto di OTHER persiste dopo reload', await altroExpanded());

  // 10) collapsed sidebar: HOME icon first + tooltip lists all five
  if (await altroExpanded()) {
    await page.click('[data-testid="nav-altro-toggle"]');
    await page.waitForTimeout(600);
  }
  await page.click('[data-testid="sidebar-collapse-btn"]');
  await page.waitForTimeout(700);
  const collapsedFirst = await page.$eval('nav[aria-label="Primary Module Navigation"] button[data-nav-item]', (e) => e.getAttribute('data-module-id'));
  record('Collapsed: HOME è la prima icona nav', collapsedFirst === 'home', collapsedFirst);
  const tooltip = await page.$eval('[data-testid="nav-altro-toggle"]', (e) => e.title || '');
  record('Collapsed: tooltip OTHER elenca i 5 moduli', tooltip.toLowerCase().startsWith('other — nexus live, temp mail, temp number, qr studio, download manager'), tooltip);
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(500);
  const collapsedOpen = await altroExpanded();
  record('Collapsed: OTHER espandibile e utilizzabile', collapsedOpen);
  const collapsedLiveVisible = collapsedOpen
    ? Boolean(await page.$('#nav-altro-items [data-module-id="live"]'))
    : false;
  record('Collapsed: NEXUS LIVE raggiungibile dalla OTHER espansa', collapsedLiveVisible);
  await page.click('[data-testid="sidebar-collapse-btn"]');
  await page.waitForTimeout(700);

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== R37 SIDEBAR E2E: ${results.length - failed.length}/${results.length} PASS ===`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name).join(' | '));
    process.exit(1);
  }
};

run().catch((e) => {
  console.error('E2E ERROR:', e.message);
  process.exit(2);
});
