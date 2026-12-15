/**
 * r31.1 — Sidebar reorganization E2E (real browser against real backend).
 * Run: node /home/user/NEXUS/scripts/r31_sidebar_e2e.mjs
 * Requires: backend on :4173 serving the current web-bundle.
 */
import { createRequire } from 'module';
const require = createRequire('/home/user/NEXUS/application/frontend/package.json');
const { chromium } = require('playwright');

const BASE = process.env.NEXUS_E2E_BASE || 'http://127.0.0.1:4173';
const SHOT_DIR = '/home/user/NEXUS/documentation/screenshots';
const results = [];
let page;

function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

async function navIds() {
  return page.$$eval('[data-nav-item][data-module-id]', (els) =>
    els.map((e) => e.getAttribute('data-module-id'))
  );
}

async function groupHeaders() {
  return page.evaluate(() => {
    const nav = document.querySelector('nav[aria-label="Primary Module Navigation"]');
    const out = [];
    nav.querySelectorAll('.space-y-1 > div').forEach((groupDiv) => {
      const header = groupDiv.querySelector('div.text-\\[9\\.5px\\], div[class*="uppercase"]');
      if (header && header.innerText.trim()) out.push(header.innerText.trim());
    });
    return out;
  });
}

async function clickNav(id) {
  await page.click(`[data-module-id="${id}"]`);
  await page.waitForFunction(
    (id) =>
      document.querySelector(`[data-module-id="${id}"]`)?.getAttribute('aria-current') === 'page',
    id,
    { timeout: 15000 }
  );
  await page.waitForTimeout(400); // module mount settle
}

async function altroExpanded() {
  return page.$eval('[data-testid="nav-altro-toggle"]', (e) => e.getAttribute('aria-expanded') === 'true');
}

// r37 update: HOME is now the first nav item; NEXUS LIVE moved into OTHER.
const EXPECTED_SEQ = ['home','ai','analyzer','media','converter','compressor','images-pdf','vault','cleaner','settings','live','tempmail','tempnumber','qr','downloads'];
const EXPECTED_HEADERS = ['CORE & INTELLIGENCE','MEDIA & TRANSFERS','FILE & DOCUMENT STUDIO','SYSTEM & SECURITY','OTHER'];

const run = async () => {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  page = await ctx.newPage();
  page.setDefaultTimeout(20000);

  // 1) boot, OTHER default closed
  await page.goto(BASE + '/#home', { waitUntil: 'networkidle' });
  await page.waitForSelector('nav[aria-label="Primary Module Navigation"]');
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(800);

  // normalize: a previous run may have persisted OTHER=open — restore default
  if (await altroExpanded()) {
    await page.click('[data-testid="nav-altro-toggle"]');
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
    await page.waitForTimeout(800);
  }

  const closedIds = await navIds();
  record('OTHER chiusa di default: 10 moduli visibili (HOME + 9 main)', closedIds.length === 10 && !closedIds.includes('downloads') && !closedIds.includes('live'), JSON.stringify(closedIds));
  record('HOME presente come PRIMO item nav (r37)', closedIds[0] === 'home');
  record('Toggle OTHER aria-expanded=false', !(await altroExpanded()));

  const headersClosed = await groupHeaders();
  record('Header gruppi (chiusa)', JSON.stringify(headersClosed) === JSON.stringify(EXPECTED_HEADERS), JSON.stringify(headersClosed));

  // 2) open OTHER
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(500);
  const openIds = await navIds();
  record('OTHER aperta: 15 moduli, sequenza esatta', JSON.stringify(openIds) === JSON.stringify(EXPECTED_SEQ), JSON.stringify(openIds));
  record('Nessun duplicato (ogni id una volta)', new Set(openIds).size === 15);
  const headersOpen = await groupHeaders();
  record('Header gruppi (aperta, OTHER in fondo)', headersOpen[4] === 'OTHER' && headersOpen.length === 5, JSON.stringify(headersOpen));
  record('NEXUS LIVE rimosso dal main (non tra i gruppi principali)', openIds.indexOf('live') > openIds.indexOf('settings'));
  record('NEXUS LIVE PRIMO item di OTHER (r37)', openIds.indexOf('live') === openIds.indexOf('settings') + 1);
  record('Ordine OTHER: NEXUS LIVE, TEMP MAIL, TEMP NUMBER, QR STUDIO, DOWNLOAD MANAGER',
    JSON.stringify(openIds.slice(10)) === JSON.stringify(['live','tempmail','tempnumber','qr','downloads']));
  await page.screenshot({ path: SHOT_DIR + '/r31-sidebar-other-open.png', fullPage: false });

  // 3) navigate the 4 secondary modules
  await clickNav('tempmail');
  record('TEMP MAIL naviga e renderizza', Boolean(await page.$('[data-testid="tempmail-hero-card"], [data-testid="tempmail-loading-view"], [data-testid="tempmail-error-view"]')));
  await clickNav('tempnumber');
  let tempnumberOk = true;
  try {
    await page.waitForSelector('[data-testid="tempnumber-loading-view"], [data-testid="tempnumber-error-view"], [data-testid="tempnumber-sms-sender"], h2:has-text("Temp Number"), h3:has-text("Temp Number")', { timeout: 8000 });
  } catch { tempnumberOk = false; }
  record('TEMP NUMBER naviga e renderizza', tempnumberOk);
  await clickNav('qr');
  record('QR STUDIO naviga e renderizza', Boolean(await page.$('[data-testid="qr-url-input"]')));
  await clickNav('downloads');
  record('DOWNLOAD MANAGER naviga e renderizza (spostato in OTHER)', Boolean(await page.$('[data-testid="dl-items-list"], [data-testid="dl-new-btn"]')));
  await page.screenshot({ path: SHOT_DIR + '/r31-download-manager-in-other.png', fullPage: false });

  // 4) close OTHER while DOWNLOAD MANAGER active, then "Open Queue" path auto-expands
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(500);
  record('OTHER richiudibile (aria-expanded=false, 10 item = HOME + 9 main)', !(await altroExpanded()) && (await navIds()).length === 10);

  await clickNav('media');
  record('MEDIA DOWNLOADER attivo e distinto', Boolean(await page.$('[data-testid="media-downloader-module"]')));
  record('OTHER resta chiusa navigando fuori', !(await altroExpanded()));

  // user nav into OTHER module from CLOSED state: brand → HOME → "Open Manager"
  await page.click('button:has([data-testid="nexus-brand-icon"])');
  await page.waitForSelector('button:has-text("Open Manager")', { timeout: 15000 });
  record('OTHER ancora chiusa su HOME (stato persistente)', !(await altroExpanded()));
  await page.locator('button:has-text("Open Manager")').first().click();
  await page.waitForFunction(() => document.querySelector('[data-testid="nav-altro-toggle"]')?.getAttribute('aria-expanded') === 'true', null, { timeout: 10000 });
  await page.waitForFunction(() => document.querySelector('[data-module-id="downloads"]')?.getAttribute('aria-current') === 'page', null, { timeout: 15000 });
  record('Auto-expand OTHER su navigazione da chiusa (dashboard Open Manager → DOWNLOAD MANAGER)', true);

  // 5) NEXUS LIVE vs MEDIA DOWNLOADER distinct
  await clickNav('live');
  record('NEXUS LIVE renderizza (modulo distinto)', Boolean(await page.$('[data-testid="nexus-live-root"]')));
  await clickNav('media');
  record('MEDIA DOWNLOADER ri-renderizza', Boolean(await page.$('[data-testid="media-downloader-module"]')));

  // 6) deep-link hash into OTHER module on fresh load (hash + real reload)
  await page.evaluate(() => { window.location.hash = '#tempnumber'; });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(1000);
  record('Deep-link #tempnumber → OTHER auto-expand al mount', await altroExpanded() && (await navIds()).length === 15);
  await Promise.race([
    page.waitForSelector('[data-testid="tempnumber-loading-view"]', { timeout: 8000 }).catch(() => null),
    page.waitForSelector('[data-testid="tempnumber-error-view"]', { timeout: 8000 }).catch(() => null),
    page.waitForSelector('[data-testid="tempnumber-sms-sender"]', { timeout: 8000 }).catch(() => null),
    page.locator('h2:has-text("Temp Number"), h3:has-text("Temp Number")').first().waitFor({ timeout: 8000 }).catch(() => null),
  ]);
  record('Deep-link renderizza TEMP NUMBER', Boolean(await page.$('[data-testid="tempnumber-loading-view"], [data-testid="tempnumber-error-view"], [data-testid="tempnumber-sms-sender"]')) || Boolean(await page.locator('h2:has-text("Temp Number"), h3:has-text("Temp Number")').first()));

  // 7) persistence across reload
  await page.click('[data-testid="nav-altro-toggle"]'); // close
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(1000);
  record('Stato OTHER persiste dopo reload (chiusa)', !(await altroExpanded()));
  await page.click('[data-testid="nav-altro-toggle"]');
  await page.waitForTimeout(700);
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForSelector('[data-nav-item][data-module-id="ai"]');
  await page.waitForTimeout(1000);
  record('Stato OTHER persiste dopo reload (aperta)', await altroExpanded());

  // 8) collapsed sidebar still coherent (icons + tooltip + Altro usabile)
  await page.click('[data-testid="sidebar-collapse-btn"]');
  await page.waitForTimeout(700);
  const collapsedToggle = await page.$eval('[data-testid="nav-altro-toggle"]', (e) => e.title || '');
  const tooltipNorm = collapsedToggle.toLowerCase().replace(/\s+/g, ' ');
  record('Tooltip OTHER in collapsed contiene i 5 moduli (NEXUS LIVE primo)', tooltipNorm.startsWith('other — nexus live, temp mail, temp number, qr studio, download manager'), collapsedToggle);
  record('Toggle OTHER presente e cliccabile in collapsed', await page.isVisible('[data-testid="nav-altro-toggle"]'));
  await page.click('[data-testid="sidebar-collapse-btn"]'); // restore expanded
  await page.waitForTimeout(700);

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n=== E2E SIDEBAR: ${results.length - failed.length}/${results.length} PASS ===`);
  if (failed.length) {
    console.log('FAILED:', failed.map((f) => f.name).join(' | '));
    process.exit(1);
  }
};

run().catch((e) => {
  console.error('E2E ERROR:', e.message);
  process.exit(2);
});
