// Backgrounds (Settings), Living Art as a plain pane, glass that bends, and the player that brings its sound back.
//   node walls.mjs
import fs from 'node:fs'; import { execFileSync } from 'node:child_process';
import { launch, rpc, setTheme, soon, BASE } from './lib.mjs';
let good = 0, bad = 0; const ok = (c, m, x = '') => { c ? (good += 1) : (bad += 1); console.log(c ? '  ok  ' : '  FAIL', m, x); };
fs.mkdirSync('walls', { recursive: true });
const shot = (n, c, s = '1600x1000') => { execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `${c}${c.includes('=') ? ':' : '='}s=${s}`, '-frames:v', '1', `walls/${n}`]); return `walls/${n}`; };
const white = shot('white.png', 'color=c=white'), wave = shot('wave.jpg', 'testsrc2');
execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=30', '-f', 'lavfi', '-i', 'sine=440:d=30', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-movflags', '+faststart', 'walls/film.mp4']);
await rpc('settings_reset'); await setTheme('glassmorphism', 'dark');
const b = await launch({ args: ['--autoplay-policy=no-user-gesture-required'] }), c = await b.newContext({ viewport: { width: 1500, height: 900 } }), p = await c.newPage(), errors = [];
p.on('pageerror', (e) => errors.push(e.message)); const t = (x) => p.getByTestId(x), go = (m) => p.evaluate((x) => { location.hash = x; }, m), kept = () => rpc('home_get');
await p.addInitScript(() => { localStorage.setItem('nexus.glass.v1', 'strong'); localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: true, scene: 'crystal', size: 'medium', side: 'right', autoEvolve: false })); });
await p.goto(`${BASE}/#settings`); await t('settings-section-back').click(); await t('wall-none').waitFor();
const back = () => p.evaluate(() => { const h = document.querySelector('.nx-back .hb:last-child'); return h ? { back: h.dataset.back, veil: Number(h.querySelector('i')?.style.opacity ?? 0), img: h.querySelector('img')?.naturalWidth ?? 0 } : null; });
ok((await back()) === null, 'at first there is no background of yours');
await t('wall-w-dusk').click(); ok(await soon(async () => (await back())?.back === 'w-dusk'), 'a ready one lies behind the page at once');
// one's own picture
await t('wall-input').setInputFiles([white, wave]); ok(await soon(async () => { const x = await back(); return x?.back === 'photo' && x.img === 1600; }, 20000), 'a picture of yours, as large as it came');
const w = await back(); ok(w.veil > 0.6, 'a white picture under white words gets the veil they need', w.veil.toFixed(2));
ok(await soon(async () => (await kept()).home?.shelf?.length === 2 && (await kept()).home.backs.all.back === 'photo'), 'both are kept in NEXUS');
for (const f of await kept().then((k) => k.home.shelf)) ok(fs.existsSync(`${(await kept()).dir}/${f.name}`), `${f.name} is in the folder of NEXUS`);
await t('wall-input').setInputFiles({ name: 'false.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') }); await p.waitForTimeout(1500); ok((await kept()).home.shelf.length === 2, 'what is not a picture is refused');
// one page with its own
await t('wall-page-media').click(); await t('wall-w-copper').click(); await go('media'); ok(await soon(async () => (await back())?.back === 'w-copper'), 'Media has its own'); await go('converter'); ok(await soon(async () => (await back())?.back === 'photo'), 'the others have the one of every page');
await go('home'); ok(await soon(async () => (await back())?.back === 'photo'), 'also Home');
// words over it can be read
const contrast = () => p.evaluate(async () => { const el = document.querySelector('.home-title'), h = document.querySelector('.nx-back .hb:last-child'), v = Number(h.querySelector('i').style.opacity), veil = getComputedStyle(h.querySelector('i')).backgroundColor.match(/[\d.]+/g).map(Number), ink = getComputedStyle(el).color.match(/[\d.]+/g).map(Number); const L = (a) => { const [r, g, b] = a.map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; }; const under = [255, 255, 255].map((x, i) => x * (1 - v) + veil[i] * v); const [x, y] = [L(ink.slice(0, 3)), L(under)].sort((m, n) => n - m); return (x + 0.05) / (y + 0.05); });
await t('home-headline').waitFor(); const k = await contrast(); ok(k >= 4.5, 'white on a white picture: still 4.5 to 1', k.toFixed(1));
// glass
await go('settings'); await t('settings-section-back').click(); await t('wall-page-all').click(); await t('wall-w-lagoon').click(); await go('converter');
ok(await soon(() => p.evaluate(() => { const l = [...document.querySelectorAll('main [data-lens]')]; return l.length >= 4 && l.every((e) => /url\(/.test(getComputedStyle(e).backdropFilter)); }), 12000), 'every card bends what is behind it');
ok(await p.evaluate(() => /url\(/.test(getComputedStyle(document.querySelector('.nx-side')).backdropFilter)), 'and so does the menu');
await setTheme('gold', 'dark'); await p.reload(); await p.waitForTimeout(1800); ok(await p.evaluate(() => document.querySelectorAll('[data-lens]').length === 0 && [...document.querySelectorAll('main, main *, .nx-side, .nx-bar, .nx-bar *')].every((e) => getComputedStyle(e).backdropFilter === 'none')), 'Gold has no blur and no bend'); ok((await back())?.back === 'w-lagoon', 'but the background, too, and after a new start');
await setTheme('glassmorphism', 'dark'); await p.reload();
// Living Art: a pane and nothing else
await go('home'); await t('living-art-stage').waitFor();
ok(await soon(async () => (await p.locator('.home-widget-art, [data-testid="home-widget-art"]').innerText()).trim() === ''), 'Living Art has no words around it');
const pane = await p.locator('.la-artwork').evaluate((e) => { const s = getComputedStyle(e); return { r: parseFloat(s.borderTopLeftRadius), w: e.offsetWidth, h: e.offsetHeight, mask: s.maskImage }; }); ok(pane.r > 12 && pane.r < 60 && pane.mask === 'none' && Math.min(pane.w, pane.h) > 150, 'it is a rectangle with round corners', JSON.stringify(pane));
ok(await soon(async () => { const tile = await t('home-widget-art').evaluate((e) => [e.offsetWidth, e.offsetHeight]), me = await p.locator('.la-artwork').evaluate((e) => [e.offsetWidth, e.offsetHeight]); return tile.join() === me.join(); }), 'as large as its place');
const sizes = [], holes = [];
// How much of the first page of Home is empty between the widgets: of every point, whether something lies there.
const hole = () => p.evaluate(() => { const g = document.querySelector('.hw-grid').getBoundingClientRect(), all = [...document.querySelectorAll('.hw-tile')].map((e) => e.getBoundingClientRect()), end = Math.max(...all.map((r) => r.bottom)); let n = 0, free = 0; for (let y = g.top + 20; y < end - 260; y += 40) for (let x = g.left + 20; x < g.right; x += 40) { n += 1; free += all.some((r) => x > r.left - 16 && x < r.right + 16 && y > r.top - 16 && y < r.bottom + 16) ? 0 : 1; } return Math.round((free / n) * 100); });
 for (const s of ['small', 'medium', 'large']) { await go('settings'); await t('settings-section-art').click(); await t(`settings-la-size-${s}`).click(); await soon(async () => (await t(`settings-la-size-${s}`).getAttribute('aria-selected')) === 'true'); await go('home'); await t('living-art-stage').waitFor(); await soon(async () => (await hole()) <= 8, 15000); holes.push(await hole()); await p.waitForTimeout(600); const q = await p.locator('.la-artwork').evaluate((e) => [e.offsetWidth, e.offsetHeight]); sizes.push(q); await p.screenshot({ path: `walls/art-${s}.png` }); }
ok(sizes[0][0] < sizes[1][0] && sizes[1][0] < sizes[2][0] && sizes[0][1] < sizes[1][1] && sizes[1][1] < sizes[2][1], 'small, medium and big', JSON.stringify(sizes)); ok(holes.every((h) => h <= 8), 'and the page closes the holes by itself', `${holes.join('%, ')}% empty`);
await p.locator('.la-artwork').click(); await t('la-full').waitFor(); await p.keyboard.press('Escape'); ok(await soon(async () => (await t('la-full').count()) === 0), 'a tap opens the whole window, Escape closes it');
// a picture taken away goes from everywhere
await go('settings'); await t('settings-section-back').click(); await t('wall-photo-0').click(); await p.locator('.wl-own').first().hover(); await t('wall-away-0').click(); ok(await soon(async () => (await kept()).home.shelf.length === 1 && !(await kept()).home.backs.all), 'a picture that is removed is not behind anything any more');
// the player: no more sound is read, although there is some to come
const film = fs.readFileSync('walls/film.mp4'), q = await c.newPage();
await q.route('**/api/rpc', async (r) => { const a = await r.fetch(), text = await a.text(); let j; try { j = JSON.parse(text); } catch { return r.fulfill({ response: a, body: text }); } const put = (o) => { if (o && typeof o === 'object') { if (Array.isArray(o.recent_files)) o.recent_files = [{ name: 'film.mp4', path: '/tmp/film.mp4', source_module: 'Media Downloader', size_bytes: 1000, completed_at: new Date().toISOString(), exists: true }]; else Object.values(o).forEach(put); } }; put(j); return r.fulfill({ response: a, body: JSON.stringify(j) }); });
await q.route(/film\.mp4/, (r) => { const m = /bytes=(\d+)-(\d*)/.exec(r.request().headers().range ?? ''), from = m ? Number(m[1]) : 0, to = m?.[2] ? Number(m[2]) : film.length - 1; return r.fulfill({ status: m ? 206 : 200, body: film.subarray(from, to + 1), headers: { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', ...(m ? { 'content-range': `bytes ${from}-${to}/${film.length}` } : {}) } }); });
await q.addInitScript(() => { const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'webkitAudioDecodedByteCount'); let stuck = 0; window.__seeks = 0; Object.defineProperty(HTMLMediaElement.prototype, 'webkitAudioDecodedByteCount', { get() { const v = d.get.call(this); if (!this.__on) { this.__on = 1; this.addEventListener('seeked', () => { window.__seeks += 1; stuck = -1; }); } if (stuck === 0 && this.currentTime > 4) stuck = v; return stuck > 0 ? stuck : v; } }); });
await q.goto(`${BASE}/#home`); await q.getByLabel('Look at film.mp4').click(); await q.getByTestId('look-video').waitFor();
ok(await soon(() => q.evaluate(() => window.__seeks > 0), 20000), 'when the sound stops the player brings it back by itself'); await q.waitForTimeout(5000);
const v = await q.getByTestId('look-video').evaluate((e) => ({ at: e.currentTime, n: window.__seeks, on: !e.paused })); ok(v.on && v.n === 1 && v.at > 6, 'once, and the film goes on', JSON.stringify(v));
{ // At every size of the window every widget is really seen: some were taken away while Home was still being laid out, and stayed invisible.
  const lost = []; for (const [w, h] of [[1280, 800], [1100, 700], [1500, 900], [1920, 1000], [820, 900]]) { const z = await c.newPage(); await z.setViewportSize({ width: w, height: h }); await z.goto(`${BASE}/#home`); await z.getByTestId('home-headline').waitFor(); await z.waitForTimeout(2500); lost.push(...(await z.evaluate(() => [...document.querySelectorAll('.hw-tile')].filter((e) => getComputedStyle(e.querySelector('.hw-body')).opacity !== '1').map((e) => e.dataset.kind))).map((x) => `${x} at ${w}`)); await z.close(); }
  ok(!lost.length, 'every widget of Home is seen, at every size of the window', lost.join(', ')); }
ok(errors.length === 0, 'no errors', errors[0] ?? ''); await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
