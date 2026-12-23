// A file or a link let go on any page: the page that takes files takes them, everywhere else NEXUS asks what to do,
// and the browser never opens the file in place of NEXUS.
import { launch, BASE, MODULES, soon } from './lib.mjs';
let bad = 0, good = 0; const ok = (v, t) => { if (v) good += 1; else bad += 1; console.log(v ? '  ok' : 'FAIL', t); };
const b = await launch(), p = await (await b.newContext({ viewport: { width: 1366, height: 860 } })).newPage(); p.on('pageerror', (e) => ok(false, `error: ${e.message}`));
await p.goto(`${BASE}/#home`); await p.waitForTimeout(2500); const t = (id) => p.getByTestId(id);
/** Like the system does it: over the page, then let go. Says whether the browser would have opened it. */
const drop = (names, { at = 'main', link = '', stay = false } = {}) => p.evaluate(async ([names, at, link, stay]) => {
  const dt = new DataTransfer(); for (const n of names) dt.items.add(new File([new Uint8Array(2048)], n, { type: n.endsWith('png') ? 'image/png' : '' })); if (link) dt.setData('text/uri-list', link);
  const el = document.querySelector(at), go = (k) => { const e = new DragEvent(k, { bubbles: true, cancelable: true, dataTransfer: dt, clientX: 700, clientY: 500 }); el.dispatchEvent(e); return e.defaultPrevented; };
  go('dragenter'); go('dragover'); await new Promise((r) => setTimeout(r, 120)); const seen = document.querySelector('[data-testid="drop-anywhere"]')?.dataset.over; if (stay) return { seen }; go('dragover'); return { seen, held: go('drop') };
}, [names, at, link, stay]);
// Open means that the new page has taken the place of the old one, however slow the computer is.
const open = async (m) => { await p.evaluate((x) => { const old = document.querySelector('.nx-page'); if (location.hash.slice(1) !== x && old) old.dataset.old = '1'; location.hash = x; }, m); await soon(() => p.evaluate(() => (document.querySelector('.nx-page:not([data-old])')?.innerText.trim().length ?? 0) > 20)); await p.waitForTimeout(600); };
const lost = [], asks = [], own = [];
for (const m of MODULES) { await open(m); const r = await drop(['a.png']); await p.waitForTimeout(350); if (!r.held) lost.push(m); if (await t('drop-choices').count()) { asks.push(m); if (r.seen !== 'true') lost.push(`${m} said nothing`); await p.keyboard.press('Escape'); await p.waitForTimeout(350); } else { own.push(m); if (r.seen === 'true') lost.push(`${m} said two things`); } }
ok(!lost.length, `no page lets the browser open the file ${lost.join(', ')}`); ok(['settings', 'analyzer', 'count', 'cleaner'].every((m) => asks.includes(m)) && ['home', 'converter', 'compressor', 'images-pdf', 'security', 'imgworkshop'].every((m) => own.includes(m)), `asks: ${asks.join(' ')} | takes it: ${own.join(' ')}`);
await open('settings'); await drop(['foto.png'], { stay: true }); await p.waitForTimeout(250); await p.screenshot({ path: 's44/drop-over.png' }); await p.waitForTimeout(700); ok(await soon(async () => (await t('drop-anywhere').getAttribute('data-over')) === 'false'), 'gone when the hand has left');
await drop(['foto.png']); await t('drop-choices').waitFor(); await p.waitForTimeout(500); await p.screenshot({ path: 's44/drop-choices.png' }); ok(await p.evaluate(() => document.activeElement?.dataset.testid?.startsWith('drop-')), 'the first answer is ready for Enter');
await t('drop-convert').click(); await p.waitForTimeout(1500); ok(await soon(async () => (await p.evaluate(() => location.hash)) === '#converter' && /foto\.png/.test(await p.locator('main').innerText())), 'the Converter opens with the file in it');
await open('analyzer'); await drop([], { link: 'https://www.youtube.com/watch?v=abc' }); await t('drop-media').click(); await p.waitForTimeout(1200); ok(await soon(async () => (await p.evaluate(() => location.hash)) === '#media' && (await p.locator('input').evaluateAll((l) => l.some((e) => /watch\?v=abc/.test(e.value))))), 'a link goes to the Media Downloader');
await open('converter'); const r = await drop([], { link: 'https://example.com/a.zip' }); ok(r.held && (await t('drop-choices').count()) === 1, 'a link on a page for files is not opened either'); await p.keyboard.press('Escape');
await b.close(); console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
