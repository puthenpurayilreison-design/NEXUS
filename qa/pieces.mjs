// A part of the page that does not arrive: NEXUS was updated while a phone still shows the page of before, or it was closed.
// Whatever is missing, there are words and a way back, never an empty window; and the page reads itself again once, not for ever.
//   BASE=http://127.0.0.1:4175 node pieces.mjs
import { launch, setTheme, BASE, MODULES, soon } from './lib.mjs';
let pass = 0, fail = 0; const ok = (c, m, x = '') => { c ? pass++ : fail++; console.log(`  ${c ? 'ok  ' : 'FAIL'} ${m}`, c ? '' : x); };
await setTheme('glassmorphism', 'dark', { sidebar_altro_open: true }); const b = await launch();
const FILE = { ai: 'AiAssistant', analyzer: 'PcAnalyzer', count: 'NxCount', media: 'MediaDownloader', transfers: 'Transfers', converter: 'FileConverter', compressor: 'UniversalCompressor', 'images-pdf': 'PdfStudio', security: 'Security', imgworkshop: 'ImgWorkshop', vault: 'PrivateVault', virus: 'VirusTotal', cleaner: 'SystemCleaner', settings: 'SettingsCenter', live: 'NexusLive', tempmail: 'TempMail', tempnumber: 'TempNumber', qr: 'QrStudio', downloads: 'DownloadManager' };
const see = async (p) => ((await p.locator('body').innerText().catch(() => '')) ?? '').replace(/\s+/g, ' ').trim();
const open = async (cut, go = '#home') => { const c = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await c.newPage(); let reads = 0; const how = { block: true }; await p.route('**/assets/*', (r) => (how.block && cut.test(r.request().url()) ? r.fulfill({ status: 404, body: 'gone' }) : r.continue())); p.on('load', () => { reads += 1; }); await p.goto(`${BASE}/${go}`).catch(() => {}); return { p, how, reads: () => reads - 1, close: () => c.close() }; };
const LOST = /This page stopped|start again|did not arrive/i;

{ // what is not needed: the About window and the living background
  const x = await open(/AboutModal|LivingArtStage/); await x.p.locator('main').waitFor(); await x.p.waitForTimeout(3500);
  ok(/Good (morning|afternoon|evening|night)|running/i.test(await see(x.p)) && x.reads() === 0, 'Home is there without the About window and the living background', (await see(x.p)).slice(0, 120)); await x.close();
}
for (const m of (process.env.ONLY ?? '').split(',').filter(Boolean).length ? process.env.ONLY.split(',') : MODULES.filter((k) => k !== 'home')) {
  const x = await open(new RegExp(`/${FILE[m]}-[\\w-]+\\.js`)); await x.p.locator('main').waitFor(); await x.p.waitForTimeout(500); await x.p.locator(`[data-module-id="${m}"]`).first().click();
  await x.p.waitForFunction((s) => new RegExp(s, 'i').test(document.body.innerText), LOST.source, { timeout: 12000 }).catch(() => {}); await x.p.waitForTimeout(1200); const words = await see(x.p);
  ok(LOST.test(words) && (await x.p.locator('main').count()) === 1, `${m}: words, and the rest of NEXUS around them`, words.slice(0, 100)); ok(x.reads() === 1, `${m}: read again by itself once`, x.reads());
  x.how.block = false; await x.p.getByRole('button', { name: /Open it again|Start again/ }).first().click(); await x.p.waitForLoadState('load'); await x.p.waitForTimeout(1800); const now = await see(x.p);
  ok(!LOST.test(now) && now.length > 60 && (await x.p.evaluate(() => location.hash)).includes(m), `${m}: comes back where it was`, now.slice(0, 100)); await x.close();
}
{ // an old page meets a new version: it only needs to be read again, and does it by itself
  const x = await open(/QrStudio-/); await x.p.locator('main').waitFor(); await x.p.waitForTimeout(500); // The new version is there from the moment the page is asked for again, not only once it has arrived.
  await x.p.route((u) => !/^\/(assets|api)\//.test(u.pathname), (r) => { if (r.request().isNavigationRequest()) x.how.block = false; return r.continue(); }); await x.p.locator('[data-module-id="qr"]').first().click();
  ok((await soon(async () => x.reads() === 1 && /Wi-?Fi/i.test(await see(x.p).catch(() => '')), 20000)) && x.reads() === 1 && !LOST.test(await see(x.p)), 'an old page reads itself again and opens where it was going', `${x.reads()} ${(await see(x.p)).slice(0, 100)}`); await x.close();
}
{ // the very first file: only the splash is there
  const x = await open(/assets\/index-[\w-]+\.js/); await x.p.getByText('did not arrive').waitFor({ timeout: 9000 }).catch(() => {}); ok(LOST.test(await see(x.p)), 'without the first file: words on the splash', (await see(x.p)).slice(0, 80));
  x.how.block = false; await x.p.getByRole('button', { name: 'Try again' }).click({ timeout: 4000 }).catch(() => {}); await x.p.locator('main').waitFor({ timeout: 9000 }).catch(() => {}); ok((await x.p.locator('main').count()) === 1, 'without the first file: comes back'); await x.close();
}
{ // the style of the version before: read again by itself, and it is there
  const c = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await c.newPage(); let gone = 0; await p.route('**/assets/index-*.css', (r) => (gone++ ? r.continue() : r.fulfill({ status: 404, body: 'gone' }))); await p.goto(`${BASE}/#home`).catch(() => {}); await p.waitForTimeout(3500);
  ok(gone === 2 && (await p.evaluate(() => getComputedStyle(document.querySelector('main')).display !== 'inline' && document.styleSheets.length > 1)), 'without the style: reads itself again and has it', gone); await c.close();
}
await b.close(); console.log(`\n${pass} ok, ${fail} failed`); process.exit(fail ? 1 : 0);
