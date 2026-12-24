#!/usr/bin/env node
/**
 * Screenshot ufficiali per il repo GitHub (documentation/screenshots/current), fatte a ogni release.
 * App reale servita dal binario appena costruito.
 * Le 19 pagine (appearance di default) + 4 temi x 2 appearance sulla Home = 27 shot.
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
  ['count', 'nx-count'],
  ['media', 'media-downloader'],
  ['transfers', 'transfers'],
  ['imgworkshop', 'imgworkshop'],
  ['live', 'nexus-live'],
  ['converter', 'file-converter'],
  ['compressor', 'compressor'],
  ['images-pdf', 'pdf-studio'],
  ['security', 'nexus-security'],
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
  // Le cifre che rotolano: la foto quando sono ferme, non a metà.
  await page.waitForFunction(() => !document.getAnimations().some((a) => a.playState === 'running' && a.effect?.target?.classList?.contains('nx-digit')), null, { timeout: 4000 }).catch(() => undefined);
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

// le pagine nell'appearance di default
for (const [id, name] of MODULES) {
  if (id === 'transfers') await page.route('**/api/rpc', r=>{const {cmd}=r.request().postDataJSON();return ['transfers_status','transfers_list'].includes(cmd)?r.fulfill({json:{ok:true,data:full[cmd]()}}):r.fallback();});
  if (id === 'count') await page.route('**/api/rpc', (r) => (r.request().postDataJSON().cmd === 'count_list' ? r.fulfill({ json: { ok: true, data: full.count_list() } }) : r.fallback()));
  await gotoModule(id);
  if (id === 'analyzer') await page.waitForTimeout(3000);
  await shot(name);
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
for (const tid of ['nexus', 'glassmorphism', 'gold', 'classic']) {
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
