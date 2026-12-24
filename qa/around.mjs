/** The computer around NEXUS: files sent to it from outside, what was copied elsewhere, paste anywhere, the keys that open it, the computer
 *  that goes off when everything is finished, and a game that fills the screen. Files stand for what only Windows can say (scripts/ci/browser_e2e.sh). */
import { spawn } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { BASE, launch, rpc, setTheme, soon, watch } from './lib.mjs';

const TELLS = process.env.AROUND ?? '/tmp/secd', at = (n) => path.join(TELLS, n), DIR = fs.mkdtempSync('/tmp/nx-around-');
let good = 0, bad = 0;
const ok = (name, yes, more = '') => { if (yes) good += 1; else bad += 1; console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); return yes; };
const tell = (file, text) => { if (text === null) fs.rmSync(at(file), { force: true }); else { fs.writeFileSync(at(file), text); } };
for (const f of ['clip.txt', 'play.txt', 'power.txt', 'touch.txt']) tell(f, null);

/* A folder of somebody, and a slow place to download from. */
const from = path.join(DIR, 'Vacanze è qui');
fs.mkdirSync(path.join(from, 'giorno 1'), { recursive: true });
fs.writeFileSync(path.join(from, 'giorno 1', 'mare.txt'), 'sale '.repeat(4000));
fs.writeFileSync(path.join(from, 'lista.txt'), 'sole');
fs.writeFileSync(path.join(DIR, 'foto.png'), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAGklEQVR4nGNkYPjPgA0wYRUdtBL/SQGMKAAAv2UDCUeyUR0AAAAASUVORK5CYII=', 'base64'));
const big = path.join(DIR, 'film grande.mp4');
fs.closeSync(fs.openSync(big, 'w')); fs.truncateSync(big, 700 * 1024 * 1024);
const prints = () => execFileSync('sh', ['-c', `cd "${DIR}" && find "Vacanze è qui" foto.png -type f -exec sha256sum {} + | sort`]).toString(), before = prints();
const BODY = Buffer.alloc(900_000, 7);
let hold = false; // the second half only comes when the test says so: how fast this computer is does not matter
const slow = http.createServer((q, r) => {
  const a = Number(/bytes=(\d+)/.exec(q.headers.range ?? '')?.[1] ?? 0), part = BODY.subarray(a);
  r.writeHead(q.headers.range ? 206 : 200, { 'content-type': 'application/octet-stream', 'content-length': part.length, 'accept-ranges': 'bytes', ...(q.headers.range ? { 'content-range': `bytes ${a}-${BODY.length - 1}/${BODY.length}` } : {}) });
  if (q.method === 'HEAD') return r.end();
  const speed = Number(new URL(q.url, 'http://x').searchParams.get('kb') ?? 200) * 1024;
  let i = 0;
  const t = setInterval(() => { if (hold && a + i > BODY.length / 2 && !r.destroyed) return; if (r.destroyed || i >= part.length) { clearInterval(t); return void r.end(); } r.write(part.subarray(i, i + speed / 10)); i += speed / 10; }, 100);
  return undefined;
}).listen(0, '127.0.0.1');
await new Promise((k) => slow.once('listening', k));
const FILE = (name, kb) => `http://127.0.0.1:${slow.address().port}/${name}?kb=${kb}`;

await setTheme('glassmorphism', 'dark', { reduced_motion: false, clipboard_offers: true, play_downloads_wait: false, play_aside: true, hotkey: '', notifications_enabled: true, dynamic_island: true });
for (const d of (await rpc('downloads_overview')).items) if (/^nx-around/.test(d.filename)) { await rpc('downloads_cancel', { id: d.id }).catch(() => {}); await rpc('downloads_delete', { id: d.id }).catch(() => {}); }
await soon(async () => !(await rpc('activity')).items.length);
const b = await launch(), sink = [];
const open = async (url = BASE) => { const c = await b.newContext({ viewport: { width: 1360, height: 860 } }), p = await c.newPage(); watch(p, sink); await p.goto(`${url}/#home`); await p.getByTestId('global-search-trigger').waitFor(); return p; };
const module = (p) => p.evaluate(() => document.querySelector('main')?.dataset.tool);
const paste = (p, { text, file } = {}, on = 'body') => p.evaluate(({ text, file, on }) => {
  const d = new DataTransfer();
  if (text) d.setData('text/plain', text);
  if (file) d.items.add(new File([Uint8Array.from(atob(file), (c) => c.charCodeAt(0))], 'image.png', { type: 'image/png' }));
  document.querySelector(on).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true }));
}, { text, file, on });
const heard = (p, detail) => p.evaluate((d) => window.dispatchEvent(new CustomEvent('nexus:around', { detail: d })), detail);

/* ---- paste anywhere ---- */
let p = await open();
const box = () => p.getByTestId('drop-choices');
await paste(p, { text: 'https://example.org/a/long%20page' });
ok('a link pasted anywhere is asked about', await box().waitFor().then(() => true, () => false));
ok('with its site as a name', (await box().innerText()).includes('example.org'));
await p.getByTestId('drop-code').click();
ok('and becomes a code', await soon(async () => (await module(p)) === 'qr' && (await p.locator('textarea, input').evaluateAll((l) => l.some((x) => x.value === 'https://example.org/a/long%20page')))));
await p.goto(`${BASE}/#home`);
await soon(async () => (await module(p)) === 'home');
await paste(p, { file: fs.readFileSync(path.join(DIR, 'foto.png')).toString('base64') });
await p.getByTestId('drop-edit').click();
ok('a pasted picture goes to the editor', await soon(async () => (await module(p)) === 'imgworkshop' && (await p.getByTestId('photo-stage').count().catch(() => 0)) + (await p.locator('canvas, img[src^="blob:"]').count()) > 0));
await p.goto(`${BASE}/#home`);
await soon(async () => (await module(p)) === 'home');
await paste(p, { text: 'Il porto antico era il cuore della città' });
await p.getByTestId('drop-ask').click();
ok('words go to NEXUS AI, and are not sent', await soon(async () => (await module(p)) === 'ai' && (await p.getByTestId('ai-composer-input').inputValue().catch(() => '')).includes('porto antico')));
await p.keyboard.press('Control+k');
await p.getByTestId('global-search-input').waitFor();
await paste(p, { text: 'https://example.org/x' }, '[data-testid="global-search-input"]');
await p.waitForTimeout(250);
ok('in a field a paste is only a paste', (await box().count()) === 0);
await p.keyboard.press('Escape');
await p.goto(`${BASE}/#converter`);
await soon(async () => (await module(p)) === 'converter');
await p.waitForTimeout(400);
await paste(p, { file: fs.readFileSync(path.join(DIR, 'foto.png')).toString('base64') });
ok('a page that takes files keeps doing it', await soon(async () => (await p.locator('.fw').innerText()).includes('image.png')) && (await box().count()) === 0);

/* ---- what was copied elsewhere ---- */
await p.goto(`${BASE}/#home`);
await soon(async () => (await module(p)) === 'home');
await p.waitForTimeout(2200);
const comeBack = () => p.evaluate(() => window.dispatchEvent(new Event('focus')));
const said = (t) => soon(async () => (await p.locator('[data-testid="nexus-island"], .isl, .nx-island').allInnerTexts().catch(() => [])).join(' ').includes(t) || (await p.locator('body').innerText()).includes(t), 5000);
tell('clip.txt', 'la mia parola segreta 1234'); await comeBack(); await p.waitForTimeout(900);
ok('words copied elsewhere are not offered', !(await p.locator('body').innerText()).includes('You copied'));
tell('clip.txt', 'private:https://example.org/reset?token=1'); await comeBack(); await p.waitForTimeout(900);
ok('nor what a password manager marks', !(await p.locator('body').innerText()).includes('You copied'));
await p.waitForTimeout(30); tell('clip.txt', 'https://example.org/manual.pdf'); await comeBack();
ok('a link is offered', await said('You copied a link'));
await p.getByRole('button', { name: 'Download', exact: true }).first().click();
ok('and one click puts it in the Download Manager', await soon(async () => (await module(p)) === 'downloads' && (await p.locator('textarea, input').evaluateAll((l) => l.some((x) => x.value.includes('manual.pdf'))))));
await p.goto(`${BASE}/#home`);
await soon(async () => (await module(p)) === 'home');
await p.waitForTimeout(300); tell('clip.txt', 'https://example.org/manual.pdf'); await comeBack(); await p.waitForTimeout(1000);
ok('the same link is not offered twice', !(await p.locator('body').innerText()).includes('You copied'));
tell('clip.txt', `file:${path.join(from, 'lista.txt')}\nfile:${path.join(DIR, 'foto.png')}`); await comeBack();
ok('copied files are offered by name', await said('You copied 2 files'));
await p.getByRole('button', { name: 'Do something with it' }).first().click();
ok('and open the same question', await box().waitFor().then(() => true, () => false) && (await box().innerText()).includes('2 files'));
await p.keyboard.press('Escape');
await soon(async () => (await box().count()) === 0 && (await p.locator('[role="dialog"]').count()) === 0);
tell('clip.txt', `picture:${path.join(DIR, 'foto.png')}`); await comeBack();
ok('a copied picture too', await said('You copied a picture'));
await rpc('settings_change', { clipboard_offers: false });
await p.reload(); await p.getByTestId('global-search-trigger').waitFor(); await p.waitForTimeout(2200);
tell('clip.txt', 'https://example.org/other.zip'); await comeBack(); await p.waitForTimeout(900);
ok('switched off, nobody looks', !(await p.locator('body').innerText()).includes('You copied') && (await rpc('clipboard_look', { since: 0 })) === null);
await rpc('settings_change', { clipboard_offers: true });

/* ---- the keys that open it ---- */
const asked = [];
await p.route('**/api/rpc', async (r) => { const q = r.request().postDataJSON(); if (q.cmd === 'window_act') { asked.push(q.args.what); return r.fulfill({ json: { ok: true, data: { ok: true } } }); } return r.continue(); });
await heard(p, { event: 'called', front: false });
ok('the keys open the search', await p.getByTestId('global-search-input').waitFor().then(() => true, () => false));
await heard(p, { event: 'called', front: true });
ok('pressed again they send NEXUS away', await soon(async () => asked.includes('minimize') && (await p.getByTestId('global-search-input').count()) === 0));
await p.goto(`${BASE}/#settings`);
await p.getByTestId('settings-section-app').click();
await soon(() => p.getByTestId('settings-hotkey-on').isEnabled()); // the page asks first whether there are keys here
await p.getByTestId('settings-hotkey-on').check({ force: true });
ok('switched on in Settings', await soon(async () => (await rpc('settings_get')).hotkey === 'Ctrl+Alt+N'));
await p.getByTestId('settings-hotkey').click();
await p.keyboard.press('Control+c');
ok('keys of every program are refused', (await p.locator('.st-keys').innerText()).includes('Hold two'));
await p.keyboard.press('Control+Shift+F9');
ok('others are taken', await soon(async () => (await rpc('settings_get')).hotkey === 'Ctrl+Shift+F9'), (await rpc('settings_get')).hotkey);
await rpc('settings_change', { hotkey: 'Ctrl+C' }).then(() => ok('the engine refuses them, too', false), () => ok('the engine refuses them, too', true));
await rpc('settings_change', { hotkey: '' });

/* ---- when everything is finished ---- */
const power = async () => (await rpc('power_state')).power, done = () => { try { return fs.readFileSync(at('power.txt'), 'utf8'); } catch { return null; } };
const get = (name, kb) => rpc('downloads_enqueue', { url: FILE(name, kb), filename: name, category: null, destination_dir: null, scheduled_at: null });
await p.goto(`${BASE}/#home`);
await soon(async () => (await module(p)) === 'home');
await rpc('power_after', { then: 'nothing' });
ok('nothing runs: the moon is not there', (await p.getByTestId('when-done').count()) === 0);
hold = true;
await get('nx-around-1.bin', 900);
await p.getByTestId('when-done').click();
await p.getByTestId('when-done-off').click();
ok('chosen while a download runs', await soon(async () => (await power()).then === 'off'));
ok('it waits for the end', (await power()).phase === 'working' && done() === null);
hold = false;
ok('then the minute stands in the island', await soon(async () => (await power()).phase === 'soon', 30000) && (await said('turns off')));
await p.getByRole('button', { name: 'Not now' }).first().click();
ok('no is no', await soon(async () => (await power()).then === 'nothing')); await p.waitForTimeout(10500); // longer than the pretended minute (NEXUS_POWER_WAIT)
ok('and nothing happened', done() === null);
// The last thing ends while somebody is still choosing: the menu stays, and the choice is about that one.
hold = true;
await get('nx-around-4.bin', 900);
await p.getByTestId('when-done').click(); await p.getByTestId('when-done-off').waitFor();
hold = false;
await soon(async () => !(await rpc('power_state')).working, 30000); await p.waitForTimeout(2500);
ok('the menu does not go away under the hand', await p.getByTestId('when-done-off').isVisible());
await p.getByTestId('when-done-off').click();
ok('chosen a moment too late, it still holds', await soon(async () => (await power()).phase === 'soon', 20000) && (await said('turns off')));
await p.getByRole('button', { name: 'Not now' }).first().click();
ok('and the moon is gone with it', await soon(async () => (await power()).then === 'nothing' && (await p.getByTestId('when-done').count()) === 0));
await rpc('power_after', { then: 'sleep' });
await get('nx-around-2.bin', 900);
tell('touch.txt', '0');
ok('somebody is here: it asks and waits', await soon(async () => (await power()).phase === 'held', 20000)); await p.waitForTimeout(10500);
ok('for as long as they stay', (await power()).phase === 'held' && done() === null);
tell('touch.txt', '900');
ok('they left: it sleeps', await soon(() => done() === 'sleep', 25000), done() ?? 'nothing');
ok('once', (await power()).then === 'nothing');
tell('power.txt', null);

/* ---- a game fills the screen ---- */
await rpc('settings_change', { play_downloads_wait: true });
const third = await get('nx-around-3.bin', 90), state = async () => (await rpc('downloads_overview')).items.find((d) => d.id === third.id);
await soon(async () => (await state()).status === 'downloading' && (await state()).downloaded_bytes > 30000);
tell('play.txt', 'vlc'); await p.waitForTimeout(4200);
ok('a film is not a game', (await state()).status === 'downloading');
tell('play.txt', 'eldenring covers');
ok('a game: the download waits', await soon(async () => (await state()).status === 'paused'), (await state()).status);
ok('and says why', await said('until your game is over'));
const kept = (await state()).downloaded_bytes;
tell('play.txt', null);
ok('the game is over: it goes on', await soon(async () => ['downloading', 'completed'].includes((await state()).status)));
ok('from where it was', (await state()).downloaded_bytes >= kept, `${kept}`);
await rpc('downloads_cancel', { id: third.id }).catch(() => {});
await rpc('settings_change', { play_downloads_wait: false });

/* ---- sent from outside: a program of its own, started with a folder and a large file ---- */
const HOST = process.env.NEXUS_HOST_BIN ?? path.resolve('../../application/backend/target/debug/nexus-host');
const start = (args, port) => { const h = spawn(HOST, args, { env: { ...process.env, NEXUS_PORT: String(port), NEXUS_DATA_DIR: path.join(DIR, `data-${port}`), NEXUS_SKIP_AUTO_YTDLP: '1', NEXUS_WEB_DIR: path.resolve('../../application/frontend/web-bundle'), NO_PROXY: '127.0.0.1,localhost' }, stdio: 'ignore' }); return h; };
const up = (port) => soon(() => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false), 20000);
const other = async (port, cmd, args = {}) => { const j = await (await fetch(`http://127.0.0.1:${port}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) })).json(); if (!j.ok) throw new Error(j.error.message); return j.data; };
let h = start(['--minimized', from], 4331);
try {
  await up(4331);
  p = await open('http://127.0.0.1:4331');
  ok('a folder sent to NEXUS is asked about', await box().waitFor({ timeout: 9000 }).then(() => true, () => false) && /Vacanze è qui, 2 files/.test(await box().innerText()));
  await p.getByTestId('drop-zip').click();
  await soon(async () => (await module(p)) === 'compressor');
  await p.getByRole('button', { name: 'Make the ZIP' }).click();
  const zip = await soon(async () => (await other(4331, 'compressor_list')).find((j) => j.status === 'completed')?.output_path, 20000);
  const names = zip ? execFileSync('python3', ['-c', 'import sys,zipfile,json; z=zipfile.ZipFile(sys.argv[1]); print(json.dumps(sorted((i.filename,i.file_size) for i in z.infolist() if not i.is_dir())))', zip]).toString().trim() : '';
  ok('packed with its shape', names === JSON.stringify([['Vacanze è qui/giorno 1/mare.txt', 20000], ['Vacanze è qui/lista.txt', 4]]).replace(/","/g, '", "') || (/mare\.txt/.test(names) && /20000/.test(names) && /lista\.txt/.test(names)), names);
  await p.reload(); await p.waitForTimeout(1500);
  ok('asked about once', (await box().count()) === 0);
  const no = await other(4331, 'given_copy', { path: '/etc/hostname' }).then(() => 'copied', (e) => e.message);
  ok('NEXUS reads only what it was given', /outside/.test(no), no);
  const link = path.join(from, 'segreto.txt'); fs.symlinkSync('/etc/hostname', link);
  const through = await other(4331, 'given_copy', { path: link }).then(() => 'copied', (e) => e.message); fs.rmSync(link);
  ok('a link in the folder opens nothing else', /outside/.test(through), through);
  await p.context().close();
} finally { h.kill('SIGKILL'); }
h = start([from], 4332);
try {
  await up(4332);
  p = await open('http://127.0.0.1:4332');
  await p.getByTestId('drop-tidy').click();
  const tidy = async () => (await p.getByTestId('order-tidy').innerText().catch(() => '')).replace(/\s+/g, ' ');
  ok('its files can be put in order', await soon(async () => (await module(p)) === 'cleaner' && /Vacanze è qui/.test(await tidy()) && /1 file/.test(await tidy())), (await tidy()).slice(0, 160));
  await p.context().close();
} finally { h.kill('SIGKILL'); }
h = start([big], 4333);
try {
  await up(4333);
  p = await open('http://127.0.0.1:4333');
  ok('a film of 700 MB', /700/.test(await box().waitFor({ timeout: 9000 }).then(() => box().innerText(), () => '')));
  const t = Date.now();
  await p.getByTestId('drop-smaller').click();
  const staged = () => fs.readdirSync(path.join(DIR, 'data-4333', 'Staging')).map((f) => fs.statSync(path.join(DIR, 'data-4333', 'Staging', f)).size);
  ok('is copied by the engine, not through the window', await soon(async () => (await module(p)) === 'compressor' && staged().includes(700 * 1024 * 1024), 30000), `${Date.now() - t} ms`);
  await p.context().close();
} finally { h.kill('SIGKILL'); }
ok('nothing of what was given has changed', prints() === before);

for (const f of ['clip.txt', 'play.txt', 'power.txt', 'touch.txt']) tell(f, null);
const wrong = sink.filter((l) => !/\b(403|404|ERR_|favicon|net::)|WebGL|GPU stall|swiftshader|AudioContext/i.test(l));
ok('no error in the page', wrong.length === 0, wrong.slice(0, 3).join(' | '));
await b.close(); slow.close(); fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${good} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
