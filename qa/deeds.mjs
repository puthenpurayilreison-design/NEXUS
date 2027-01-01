/** The search as a list of things to do (utils/deeds.ts): how people would ask for each, in Italian and in English, and that every one
 *  of them really opens its part of the tool. */
import './ts.mjs';
import { BASE, launch, setTheme, soon, watch } from './lib.mjs';
const { DEEDS, deedsFor } = await import('/home/claude/nexus/application/frontend/src/utils/deeds.ts'.replace('/home/claude/nexus', process.env.NEXUS_REPO ?? '/home/claude/nexus'));
let good = 0, bad = 0;
const ok = (name, yes, more = '') => { if (yes) good += 1; else bad += 1; if (!yes || more) console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); return yes; };

/* ---- the words ---- */
const ASKED = {
  'pdf-join': ['unire due pdf', 'come unisco dei pdf', 'dividere un pdf', 'merge pdf', 'split pdf pages'],
  'pdf-sign': ['firmare un pdf', 'compilare un modulo', 'sign a pdf', 'fill in form'],
  'pdf-small': ['comprimere pdf', 'pdf più piccolo riduci', 'compress a pdf'],
  'pdf-from': ['foto in pdf', 'pdf from pictures'], 'pdf-out': ['pdf in jpg', 'export pdf png'], 'pdf-numbers': ['numerare le pagine', 'page numbers'],
  'pdf-lock': ['proteggere un pdf', 'password pdf'], 'pdf-mark': ['filigrana', 'watermark pdf'], 'pdf-find': ['ocr', 'riconoscere il testo'],
  'photo-edit': ['modificare una foto', 'ritaglia immagine', 'crop photo'], 'photo-cut': ['togli lo sfondo', 'rimuovere sfondo da una foto', 'remove background'], 'photo-poster': ['fare una locandina', 'volantino', 'make a poster'],
  'zip-out': ['estrarre un archivio', 'scompattare rar', 'aprire un file 7z', 'unzip', 'extract rar'], 'zip-in': ['creare uno zip', 'comprimere una cartella', 'pack folder zip'], fit: ['video per discord', 'file per whatsapp', 'under size limit discord'], mp3: ['estrarre audio da un video', 'video in mp3', 'audio from video'],
  'clean-tidy': ['ordinare i download', 'riordina il desktop', 'sort files'], 'clean-rename': ['rinominare tanti file', 'batch rename'], 'clean-xray': ['cosa occupa spazio', 'large files'], 'clean-twins': ['file doppioni', 'trova duplicati', 'duplicates'],
  'pc-net': ['velocità internet', 'speedtest', 'misurare la connessione'], 'pc-health': ['salute del computer', 'stato della batteria'], 'pc-start': ['programmi all’avvio', 'autostart'], 'pc-live': ['task manager', 'computer lento'],
  'virus-file': ['controllare se un file ha un virus', 'antivirus', 'scan a file'], 'virus-pc': ['cercare miner nel computer', 'trojan nascosti', 'malware scan pc'],
  'safe-lock': ['cifrare dei file', 'proteggere file', 'encrypt files'], 'safe-data': ['metadati di una foto', 'exif', 'gps foto'], 'safe-clean': ['togliere i metadati', 'remove metadata'], 'safe-ai': ['è scritto da chatgpt', 'ai detector', 'intelligenza artificiale'], 'safe-hide': ['oscurare dati', 'redact'], 'safe-take': ['estrarre tabelle da un sito', 'scrape'],
  'send-near': ['inviare al telefono', 'mandare file al telefono vicino', 'send to iphone'], 'qr-read': ['leggere un qr', 'scansiona codice', 'scan qr'], 'qr-many': ['etichette', 'stampare tanti codici'], 'ai-study': ['studiare per la verifica', 'ripassare', 'flashcards'], 'count-dates': ['importare il calendario', 'compleanni dei contatti'],
  'set-copy': ['backup', 'copia di tutto', 'ripristinare'], 'set-smooth': ['fps', 'quanti hz', 'test fluidità'], 'set-phone': ['usare dal telefono', 'use from phone'], 'set-keys': ['scorciatoia globale', 'hotkey'], 'set-off': ['spegni il computer quando hai finito', 'shutdown when finished', 'spegnere il computer'], 'set-look': ['cambiare tema', 'colori', 'change theme'],
};
for (const [id, list] of Object.entries(ASKED)) for (const q of list) { const got = deedsFor(q).map((d) => d.id); ok(`“${q}” finds ${id}`, got.slice(0, 3).includes(id), got.slice(0, 3).includes(id) ? '' : `got ${got.join(', ') || 'nothing'}`); }
ok('every thing to do is asked for here', DEEDS.every((d) => ASKED[d.id]), `${DEEDS.length} things, ${Object.values(ASKED).flat().length} ways to ask`);
ok('no name twice', new Set(DEEDS.map((d) => d.id)).size === DEEDS.length);
for (const q of ['', 'a', 'il', 'di', 'zzqqxx', 'come si', '20% of 50', '2026-12-25', 'https://example.org']) ok(`“${q}” asks for nothing`, deedsFor(q).length === 0, deedsFor(q).length ? deedsFor(q).map((d) => d.id).join() : '');
const t0 = performance.now(); for (let i = 0; i < 2000; i += 1) deedsFor('spegni il computer quando hai finito'); ok('quick enough for every key', (performance.now() - t0) / 2000 < 0.5, `${((performance.now() - t0) / 2000).toFixed(3)} ms`);

/* ---- each of them opens ---- */
await setTheme('nexus', 'dark', { reduced_motion: true });
const b = await launch(), sink = [], p = await (await b.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
watch(p, sink);
const TAB = { 'images-pdf': (i) => `pdf-tab-${i}`, imgworkshop: (i) => `imgw-tab-${i}`, cleaner: (i) => `cleaner-tab-${i}`, security: (i) => `security-tab-${i}`, qr: (i) => `qr-tab-${i}`, settings: (i) => `settings-section-${i}`, transfers: () => 'transfers-tab-near', ai: () => 'ai-part-study', analyzer: (i) => ({ internet: 'speed-internet', health: 'analyzer-tab-diagnostics', startup: 'analyzer-tab-startup', live: 'analyzer-tab-live' })[i] };
const chosen = (id) => p.getByTestId(id).first().evaluate((e) => ['aria-selected', 'aria-checked', 'aria-pressed', 'aria-current'].some((a) => ['true', 'page'].includes(e.getAttribute(a) ?? ''))).catch(() => false);
await p.goto(`${BASE}/#home`); await p.getByTestId('global-search-trigger').waitFor();
for (const d of DEEDS) {
  await p.keyboard.press('Control+k');
  await p.getByTestId('global-search-input').fill(ASKED[d.id][0]);
  const row = p.getByTestId(`spotlight-deed-${d.id}`);
  if (!ok(`${d.title}: in the list`, await row.waitFor({ timeout: 6000 }).then(() => true, () => false))) { await p.keyboard.press('Escape'); continue; }
  await row.click();
  const tab = TAB[d.module]?.(d.intent);
  ok(`${d.title}: opens`, await soon(async () => (await p.evaluate(() => document.querySelector('main')?.dataset.tool)) === d.module && (tab ? await chosen(tab) : d.module === 'count' ? (await p.getByTestId('count-dates-file').count()) > 0 : true)), tab && !(await chosen(tab)) ? tab : '');
  if (d.module === 'count') await p.keyboard.press('Escape');
}
/* "pdf" is a place, "firmare un pdf" a thing to do. */
await p.keyboard.press('Control+k'); await p.getByTestId('global-search-input').fill('pdf'); await p.waitForTimeout(500);
ok('one name brings the tool first', (await p.locator('#spotlight-list [role=option]').first().innerText()).startsWith('PDF Studio'));
await p.getByTestId('global-search-input').fill('firmare un pdf'); await p.waitForTimeout(500);
ok('a thing to do comes first when it is one', (await p.locator('#spotlight-list [role=option]').first().innerText()).startsWith('Sign or fill in a PDF'));
await p.keyboard.press('Enter');
ok('and Enter does it', await soon(async () => chosen('pdf-tab-write')));
/* Asked for before the file is there. */
await p.keyboard.press('Control+k'); await p.getByTestId('global-search-input').fill('video in mp3'); await p.getByTestId('spotlight-deed-mp3').click();
await p.getByTestId('converter-dropzone-input').setInputFiles('cv/duelingue.mkv');
ok('the film that comes next becomes a sound', await soon(async () => (await p.getByTestId('converter-target-select').first().getAttribute('data-value')) === 'mp3'));
/* The same on a slow computer: the film is there before NEXUS knows what it can become. */
await p.route('**/api/rpc', async (r) => { if (r.request().postDataJSON()?.cmd === 'converter_formats') await new Promise((ok) => setTimeout(ok, 2500)); return r.continue().catch(() => undefined); });
await p.goto(`${BASE}/?slow=1#home`); await p.getByTestId('global-search-trigger').click(); await p.getByTestId('global-search-input').fill('video in mp3'); await p.getByTestId('spotlight-deed-mp3').click();
await p.getByTestId('converter-dropzone-input').setInputFiles('cv/duelingue.mkv');
ok('also when it comes before the list of formats', await soon(async () => (await p.getByTestId('converter-target-select').first().getAttribute('data-value').catch(() => '')) === 'mp3'));
await p.unroute('**/api/rpc');
await p.keyboard.press('Control+k'); await p.getByTestId('global-search-input').fill('video per discord'); await p.getByTestId('spotlight-deed-fit').click();
await p.getByTestId('compressor-dropzone-input').setInputFiles('cv/duelingue.mkv');
ok('and one for Discord gets its limit', await soon(async () => chosen('preset-fit')));

const errors = sink.filter((x) => !/403|ERR_BLOCKED|ERR_TUNNEL|ERR_ABORTED/.test(x));
ok('no error in the page', !errors.length, errors.slice(0, 3).join(' | '));
await b.close();
await setTheme('nexus', 'dark', { reduced_motion: false });
console.log(`\n${good} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
