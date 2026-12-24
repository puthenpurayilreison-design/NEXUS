// The photo of a telephone, HEIC and lying on its side as an iPhone writes it, wherever a photo can be given: it opens upright with its
// details. With an FFmpeg from before HEIC it is said in words, and no torn frame stays. The same for a scan in TIFF.
//   DATA=<folder of the engine> node phone_photo.mjs
import fs from 'fs'; import path from 'path'; import { launch, rpc, BASE, setTheme, soon, watch } from './lib.mjs';
let good = 0, bad = 0; const is = (v, m, x = '') => { v ? good++ : bad++; console.log(`  ${v ? 'ok  ' : 'FAIL'} ${m}`, v ? '' : x); };
const S = `${process.cwd()}/s-phone`; fs.rmSync(S, { recursive: true, force: true }); fs.mkdirSync(S, { recursive: true });
const photo = path.join(S, 'IMG_0042.heic'), scan = path.join(S, 'scansione.tif'); fs.copyFileSync('fixtures/phone.heic', photo); fs.copyFileSync('cv/piccola.tif', scan);
await setTheme('nexus', 'light'); const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); const p = await ctx.newPage(); const errs = []; watch(p, errs); const t = (x) => p.getByTestId(x);
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), done = /completed|failed|cancel/;
const turn = async (source_path, target_format) => { const [j] = await rpc('converter_batch_enqueue', { jobs: [{ source_path, target_format }] }); for (let i = 0; i < 200; i += 1) { const x = (await rpc('converter_list')).find((y) => y.id === j.id); if (x && done.test(x.status)) return x; await wait(100); } return { status: 'too long' }; };
/** Width, height and the four corners, as the browser sees the file. */
const seen = async (file) => p.evaluate(async (d) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(d), (c) => c.charCodeAt(0))])), c = new OffscreenCanvas(i.width, i.height), g = c.getContext('2d'); g.drawImage(i, 0, 0); return [i.width, i.height, ...[[9, 9], [i.width - 9, 9], [9, i.height - 9], [i.width - 9, i.height - 9]].map(([x, y]) => { const q = g.getImageData(x, y, 1, 1).data; return q[0] > 200 && q[1] > 200 ? 'white' : q[0] > 150 ? 'red' : q[1] > 120 ? 'green' : 'blue'; })].join(' '); }, fs.readFileSync(file).toString('base64'));
const UPRIGHT = '600 800 red green blue white', says = (re) => p.waitForFunction((s) => [...document.querySelectorAll('[data-testid="live-island"], [role="alert"], .nx-toast')].some((x) => new RegExp(s, 'i').test(x.textContent)), re.source, { timeout: 15000 }).then(() => true, () => false);
const OLD = /too old for HEIC/;

await p.goto(`${BASE}/#home`);
console.log('# File Converter'); const j = await turn(photo, 'jpg'), knows = j.status === 'completed';
if (knows) is((await seen(j.output_path)) === UPRIGHT, 'to JPG, upright', await seen(j.output_path)); else is(OLD.test(j.error_msg ?? ''), 'this FFmpeg does not know HEIC, and it is said', JSON.stringify(j).slice(0, 300));
is((await rpc('converter_formats').catch(() => ({ image: [] }))).image.includes('heic'), 'it is in the list of what goes in');

console.log('# Home'); await t('home-intake').waitFor(); await p.waitForTimeout(700); await p.locator('[data-testid="home-intake"] input[type=file]').setInputFiles(photo);
is(await soon(async () => /Edit the photo[\s\S]*Remove the background/.test(await t('home-intake').innerText())), 'it is a photo, and offered as one', await t('home-intake').innerText());

console.log('# Image Editor'); await p.goto(`${BASE}/?a=1#imgworkshop`); await t('imgw-tab-cut').click(); await t('imgw-bg-drop-input').setInputFiles(photo);
if (knows) is(await soon(() => p.evaluate(() => { const i = document.querySelector('.iw-before'); return i?.naturalWidth === 600 && i.naturalHeight === 800 && getComputedStyle(i).visibility === 'visible'; }), 15000), 'Remove background shows it upright'); else { is(await says(OLD), 'Remove background says why not'); is((await p.locator('main img[src^="blob:"]').count()) === 0, 'and keeps no torn frame'); }
await p.goto(`${BASE}/?a=2#imgworkshop`); await t('imgw-tab-cut').click(); await t('imgw-bg-drop-input').setInputFiles([scan]); is(await soon(() => p.evaluate(() => (document.querySelector('.iw-before')?.naturalWidth ?? 0) > 1), 15000), 'a scan in TIFF opens there, too');
await p.goto(`${BASE}/?a=3#imgworkshop`); await t('imgw-tab-poster').click(); await t('iw-canvas').waitFor(); await p.waitForTimeout(2500); const n = Number(await t('iw-canvas').getAttribute('data-layers')); await t('iw-image-input').setInputFiles(photo);
if (knows) is(await soon(async () => Number(await t('iw-canvas').getAttribute('data-layers')) === n + 1, 12000), 'it goes on a poster'); else is((await says(OLD)) && Number(await t('iw-canvas').getAttribute('data-layers')) === n, 'the poster says why not, and has no empty layer');
await p.goto(`${BASE}/?a=4#imgworkshop`); await t('imgw-tab-photo').click(); await p.locator('.iw-view:not([hidden]) input[type=file]').first().setInputFiles(photo);
if (knows) { is(await soon(async () => /600 × 800|600×800/.test(await p.locator('main').innerText()), 15000), 'Photo knows its size', (await p.locator('main').innerText()).slice(0, 300)); await p.screenshot({ path: `${S}/photo.png` }); } else is(await says(OLD), 'Photo says why not');

console.log('# NEXUS Security'); await p.goto(`${BASE}/?a=5#security`); await t('security-tab-hide').click(); await t('security-hide-drop-input').setInputFiles(photo);
if (knows) is(await soon(() => p.evaluate(() => { const c = document.querySelector('[data-testid="sx-canvas"]'); return c?.width === 600 && c.height === 800; }), 15000), 'names and faces can be hidden on it'); else is(await says(OLD), 'Hide says why not');

console.log('# PDF Studio'); await p.goto(`${BASE}/?a=6#images-pdf`); await t('pdf-tab-images-to-pdf').click(); await t('images-pdf-file-input').setInputFiles([photo, scan]);
if (knows) { is(await soon(() => p.evaluate(() => [...document.querySelectorAll('main img')].some((i) => i.naturalWidth === 600 && i.naturalHeight === 800)), 15000), 'its page shows it'); const st = await rpc('pdf_images_merge', { images: [{ path: photo, rotation_deg: 0 }], output_filename: 'telefono', page_size: 'fit', orientation: 'auto', margin_pt: 0, compress: false, compression_preset: null }); const page = (await rpc('pdf_inspect', { path: st.output_path })).pages[0]; is(Math.abs(page.width_pt / page.height_pt - 0.75) < 0.01, 'and becomes a page as high as it is', JSON.stringify(page)); } else is((await says(OLD)) && (await p.locator('main img[src^="blob:"]').count()) <= 1, 'the PDF says why not, and the scan stays');
is(await soon(() => p.evaluate(() => [...document.querySelectorAll('main img')].some((i) => i.src.startsWith('blob:') && i.naturalWidth > 1 && i.naturalWidth !== 600)), 12000), 'the scan is seen in the PDF, too');

// What was brought to the engine only to be turned into a picture is not left there. Photo and the converter keep theirs as long as they work with it.
if (process.env.DATA) { const left = fs.existsSync(`${process.env.DATA}/Staging`) ? fs.readdirSync(`${process.env.DATA}/Staging`).filter((x) => /IMG_0042\.heic$|scansione\.tif$/.test(x)) : []; is(left.length <= 1, 'no copy of it is left behind', left.join()); is(!fs.existsSync(`${process.env.DATA}/staged_uploads`) || !fs.readdirSync(`${process.env.DATA}/staged_uploads`).some((x) => x.startsWith('photo_')), 'and what is shown lies where NEXUS clears up'); }
const odd = errs.filter((e) => !/GL Driver|GPU stall|ERR_FILE_NOT_FOUND|ERR_ABORTED|willReadFrequently|\/api\/rpc|status of 4/.test(e)); is(!odd.length, 'nothing wrong in the console', odd.slice(0, 4).join(' | '));
console.log(`${good} ok, ${bad} failed`); await b.close(); fs.rmSync(S, { recursive: true, force: true }); process.exit(bad ? 1 : 0);
