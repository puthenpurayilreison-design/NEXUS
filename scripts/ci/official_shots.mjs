#!/usr/bin/env node
/**
 * r41_final_shots-adapted: screenshot ufficiali 1.0.0.41 per il repo GitHub.
 * App reale servita dal binario pack41 (bundle EMBEDDED, no NEXUS_WEB_DIR).
 * 15 moduli (appearance di default) + 3 temi x 2 appearance su Home = 21 shot.
 * Dati: profilo dati fresco e vuoto (nessun dato personale).
 */
import { createRequire } from 'module';
import fs from 'fs';
import { full } from '/home/user/NEXUS/qa/demo_data.mjs';
import { fake } from '/home/user/NEXUS/qa/fakepc.mjs';
const require = createRequire('/home/user/NEXUS/application/frontend/');
const { chromium } = require('playwright');

const BASE = 'http://127.0.0.1:4177';
const OUT = '/home/user/NEXUS/documentation/screenshots/current';
fs.mkdirSync(OUT, { recursive: true });

const MODULES = [
  ['home', 'home-living-art'],
  ['ai', 'ai-assistant'],
  ['analyzer', 'pc-analyzer'],
  ['media', 'media-downloader'],
  ['transfers', 'transfers'],
  ['live', 'nexus-live'],
  ['converter', 'file-converter'],
  ['compressor', 'compressor'],
  ['images-pdf', 'pdf-studio'],
  ['qr', 'qr-studio'],
  ['vault', 'private-vault'],
  ['cleaner', 'system-cleaner'],
  ['downloads', 'download-manager'],
  ['tempmail', 'temp-mail'],
  ['tempnumber', 'temp-number'],
  ['settings', 'settings'],
];

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForTimeout(4200); // init 3D livingArt ~1.2s + cascade
// PC Analyzer: answers come from qa/fakepc.mjs (fake data for pictures),
// not from the sanitize proxy's rewritten machine values.
await fake(page);

async function shot(name) {
  await page.screenshot({ path: `${OUT}/${name}.png` });
  console.log('shot:', name);
}

async function gotoModule(id) {
  const sel = `[data-nav-item][data-module-id="${id}"]`;
  try {
    await page.click(sel, { timeout: 5000 });
  } catch {
    await page.goto(`${BASE}/#${id}`, { waitUntil: 'domcontentloaded' });
  }
  await page.waitForTimeout(1600);
}

// 15 moduli nell'appearance di default
for (const [id, name] of MODULES) {
  if (id === 'transfers') await page.route('**/api/rpc', r=>{const {cmd}=r.request().postDataJSON();return ['transfers_status','transfers_list'].includes(cmd)?r.fulfill({json:{ok:true,data:full[cmd]()}}):r.fallback();});
  await gotoModule(id);
  if (id === 'analyzer') await page.waitForTimeout(3000);
  await shot(name);
  if (id === 'tempmail') {
    await page.route('**/api/rpc', r => { const {cmd} = r.request().postDataJSON(); return ['alias_list','alias_status'].includes(cmd) ? r.fulfill({json:{ok:true,data:full[cmd]()}}) : r.fallback(); });
    await page.getByTestId('alias-tab-alias').click(); await page.getByTestId('alias-list').waitFor(); await shot('tempalias-alias');
    await page.getByTestId('alias-tab-mail').click();
  }
}

// 6 combinazioni tema x appearance sulla Home (via Settings reali)
async function setAppearance(mode) {
  await gotoModule('settings');
  const sel = `[data-testid="settings-theme-${mode}"]`;
  try { await page.click(sel, { timeout: 4000 }); } catch { console.log('appearance ctl assente:', mode); }
  await page.waitForTimeout(900);
}
async function setTheme(tid) {
  await gotoModule('settings');
  const sel = `[data-testid="settings-theme-card-${tid}"]`;
  try { await page.click(sel, { timeout: 4000 }); } catch { console.log('theme card assente:', tid); }
  await page.waitForTimeout(900);
}
for (const tid of ['nexus', 'glassmorphism', 'gold']) {
  await setTheme(tid);
  for (const mode of ['dark', 'light']) {
    await setAppearance(mode);
    await gotoModule('home');
    await page.waitForTimeout(1200);
    await shot(`home-theme-${tid}-${mode}`);
  }
}

await gotoModule('home');
console.log('pageerrors:', errors.length);
console.log('done:', fs.readdirSync(OUT).length, 'file');
await browser.close();
