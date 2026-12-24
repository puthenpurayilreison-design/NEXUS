/** Settings › Copies: everything in one locked file, put back here and on another computer, and back again. NEXUS really closes and opens. */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { launch, soon, watch } from './lib.mjs';

const DIR = fs.mkdtempSync('/tmp/nx-copies-'), STICK = path.join(DIR, 'Chiavetta USB'), WORD = 'il mare è calmo 26';
const HOST = process.env.NEXUS_HOST_BIN ?? path.resolve('../../application/backend/target/debug/nexus-host'), WEB = path.resolve('../../application/frontend/web-bundle');
let good = 0, bad = 0;
const ok = (name, yes, more = '') => { if (yes) good += 1; else bad += 1; console.log(`${yes ? 'ok  ' : 'FAIL'} ${name}${more ? ` (${more})` : ''}`); return yes; };
const env = (port) => ({ ...process.env, NEXUS_PORT: String(port), NEXUS_DATA_DIR: path.join(DIR, `data-${port}`), NEXUS_SKIP_AUTO_YTDLP: '1', NEXUS_WEB_DIR: WEB, NO_PROXY: '127.0.0.1,localhost', HOME: path.join(DIR, 'home'), XDG_DATA_HOME: path.join(DIR, 'home', 'share') });
const start = (port) => spawn(HOST, [], { env: env(port), stdio: 'ignore', detached: true }).unref();
/** NEXUS starts itself again: its number changes, its folder does not. */
const mine = () => fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p)).filter((p) => { try { return fs.readFileSync(`/proc/${p}/environ`, 'utf8').includes(DIR) && /nexus-host/.test(fs.readFileSync(`/proc/${p}/cmdline`, 'utf8')); } catch { return false; } }).map(Number);
const up = (port) => soon(() => fetch(`http://127.0.0.1:${port}/api/health`).then((r) => r.ok, () => false), 30000);
const ask = async (port, cmd, args = {}) => { const j = await (await fetch(`http://127.0.0.1:${port}/api/rpc`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) })).json(); if (!j.ok) throw new Error(j.error.message); return j.data; };
const titles = async (port) => (await ask(port, 'count_list')).counts.map((c) => c.title).sort().join(',');
const count = (port, title) => ask(port, 'count_save', { id: null, plan: { title, category: 'custom', date: '2027-06-10' } });

fs.mkdirSync(path.join(DIR, 'home'), { recursive: true });
fs.mkdirSync(STICK);
start(4334);
await up(4334);
await ask(4334, 'settings_change', { backup_dir: STICK, theme_id: 'gold', theme: 'light' });
await count(4334, 'Esame');
await count(4334, 'Mare');
const VAULT = 'una cassaforte 4 parole';
await ask(4334, 'vault_initialize', { master_password: VAULT });
await ask(4334, 'vault_unlock', { master_password: VAULT }).catch(() => {});
await ask(4334, 'vault_upsert_item', { id: null, category: 'login', folder: '', favorite: false, tags: [], data: { title: 'Posta', username: 'reef', email: '', password: 'segretissima-88', url: '', notes: '', otp: '', custom_fields: {} } });
await ask(4334, 'service_key', { id: 'tmdb', key: 'x' }).catch(() => {});

process.on('exit', () => mine().forEach((pid) => { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }));
const b = await launch(), sink = [], ctx = await b.newContext({ viewport: { width: 1360, height: 900 } });
const page = async (port) => { const p = await ctx.newPage(); watch(p, sink); await p.goto(`http://127.0.0.1:${port}/#settings`); await p.getByTestId('settings-section-copies').click(); await p.getByTestId('copies-password').waitFor(); return p; };
let p = await page(4334);
await p.evaluate(() => localStorage.setItem('nexus.sea', 'off'));
await p.evaluate(async () => { document.dispatchEvent(new Event('visibilitychange')); });
await ask(4334, 'page_memory', { memory: await p.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('nexus')).map((k) => [k, localStorage.getItem(k)]))) });

/* ---- made, and read again ---- */
await p.getByTestId('copies-password').fill('corta');
await p.getByTestId('copies-again').fill('corta');
ok('a short password is refused', await p.getByTestId('copies-make').isDisabled());
await p.getByTestId('copies-password').fill(WORD);
await p.getByTestId('copies-again').fill(`${WORD}!`);
ok('two different ones, too', await p.getByTestId('copies-make').isDisabled() && (await p.getByTestId('settings-copies').innerText()).includes('not the same'));
await p.getByTestId('copies-again').fill(WORD);
await p.getByTestId('copies-make').click();
ok('a copy is made and read again', await p.getByTestId('copies-made').waitFor({ timeout: 40000 }).then(() => true, () => false), (await p.getByTestId('copies-made').innerText().catch(() => '')).split('\n')[0]);
const file = fs.readdirSync(STICK).find((f) => f.endsWith('.nxsafe'));
ok('it is where it was wanted', Boolean(file) && fs.readdirSync(STICK).length === 1, file);
const raw = fs.readFileSync(path.join(STICK, file)).toString('latin1');
ok('nothing in it can be read', !['Esame', 'segretissima', 'SQLite format', 'nexus.db', WORD].some((w) => raw.includes(w)));
ok('it is in the list', (await p.getByTestId('copies-open').count()) === 1);

/* ---- something changes, and the copy comes back ---- */
const first = (await ask(4334, 'count_list')).counts.find((c) => c.title === 'Mare');
await ask(4334, 'count_delete', { id: first.id });
await count(4334, 'Dopo la copia');
await count(4334, 'Ancora dopo');
await ask(4334, 'settings_change', { theme_id: 'nexus', theme: 'dark' });
await p.evaluate(() => localStorage.setItem('nexus.sea', 'on'));
await p.getByTestId('copies-open').click();
await p.getByTestId('copies-word').fill('non è questa');
await p.getByTestId('copies-look').click();
ok('a wrong password is said', await soon(async () => (await p.getByTestId('copies-dialog').innerText()).includes('password is wrong'), 20000));
await p.getByTestId('copies-word').fill(WORD);
await p.getByTestId('copies-look').click();
await p.getByTestId('copies-ready').waitFor({ timeout: 40000 });
const table = (await p.getByTestId('copies-ready').innerText()).replace(/\s+/g, ' ');
ok('it shows what is in it and what is here', /Countdowns 2 3/.test(table) && /Things in the vault 1 1/.test(table), table.slice(0, 150));
ok('nothing has changed yet', (await titles(4334)) === 'Ancora dopo,Dopo la copia,Esame');
const was = mine();
await p.getByTestId('copies-put-back').click();
ok('NEXUS says that it starts again', await p.getByTestId('nexus-again').waitFor({ timeout: 8000 }).then(() => true, () => false));
ok('and it does, by itself', await soon(async () => { const now = mine(); return now.length === 1 && !was.includes(now[0]) && (await up(4334)); }, 40000), `${was} then ${mine()}`);
ok('the countdowns of then are back', await soon(async () => (await titles(4334).catch(() => '')) === 'Esame,Mare', 20000), await titles(4334).catch((e) => e.message));
ok('and the look of then', (await ask(4334, 'settings_get')).theme_id === 'gold');
ok('the page comes back, too, with what it remembered', await soon(async () => (await p.evaluate(() => localStorage.getItem('nexus.sea')).catch(() => null)) === 'off', 30000));
await ask(4334, 'vault_unlock', { master_password: VAULT });
ok('the vault opens with its own password', (await ask(4334, 'vault_list_items')).some((i) => i.data.title === 'Posta' && i.data.password === 'segretissima-88'));
ok('it is told', (await ask(4334, 'notifications_list')).some((n) => n.title === 'Your copy is back' && /can go back to it/.test(n.message)));

/* ---- and back to what was there before ---- */
await p.goto('http://127.0.0.1:4334/#settings');
await p.getByTestId('settings-section-copies').click();
await p.getByTestId('copies-undo').click();
ok('back to what was here before', await soon(async () => (await titles(4334).catch(() => '')) === 'Ancora dopo,Dopo la copia,Esame', 40000), await titles(4334).catch((e) => e.message));
ok('nothing was thrown away', (await ask(4334, 'copies_state')).before.length === 1);

/* ---- by itself ---- */
await p.getByTestId('nexus-again').waitFor({ state: 'detached', timeout: 40000 });
await p.getByTestId('settings-section-copies').click();
await p.getByTestId('copies-every-day').click();
ok('without a password it asks for one', await soon(async () => (await p.locator('body').innerText()).includes('Write a password above first')));
await p.getByTestId('copies-password').fill(WORD);
await p.getByTestId('copies-again').fill(WORD);
await p.getByTestId('copies-every-day').click();
ok('every day from now on', await soon(async () => { const s = await ask(4334, 'copies_state'); return s.every === 'day' && s.password; }));
ok('the password is in no list', !JSON.stringify(await ask(4334, 'copies_state')).includes(WORD) && !fs.readFileSync(path.join(DIR, 'data-4334', 'nexus.db')).toString('latin1').includes(WORD));
await ask(4334, 'copies_every', { every: 'never', keep: 5 });

/* ---- another computer ---- */
start(4335);
await up(4335);
const q = await page(4335);
await q.getByTestId('copies-file').setInputFiles(path.join(STICK, file));
await q.getByTestId('copies-word').fill(WORD);
await q.getByTestId('copies-look').click();
await q.getByTestId('copies-put-back').click({ timeout: 40000 });
ok('on another computer everything is there', await soon(async () => (await titles(4335).catch(() => '')) === 'Esame,Mare', 40000), await titles(4335).catch((e) => e.message));
await ask(4335, 'vault_unlock', { master_password: VAULT }).then(() => ok('its vault, too', true), (e) => ok('its vault, too', false, e.message));
const s = await ask(4335, 'settings_get');
ok('its folders are the ones of that computer', s.conversion_output_dir.startsWith(path.join(DIR, 'data-4335')), s.conversion_output_dir);
const other = path.join(DIR, 'altro.nxsafe');
fs.writeFileSync(other, 'non è una copia');
// The page comes back by itself first.
await q.getByTestId('nexus-again').waitFor({ state: 'detached', timeout: 40000 });
await q.getByTestId('settings-section-copies').click();
await q.getByTestId('copies-file').setInputFiles(other);
await q.getByTestId('copies-word').fill(WORD);
await q.getByTestId('copies-look').click();
ok('a file that is no copy is refused', await soon(async () => /not a file locked|not a copy/.test(await q.getByTestId('copies-dialog').innerText()), 20000));

/* A copy let go anywhere in the window. */
await q.getByRole('dialog').getByRole('button', { name: 'Close' }).first().click();
await q.goto('http://127.0.0.1:4335/#home'); await q.getByTestId('global-search-trigger').waitFor();
const copyFile = fs.readdirSync(STICK).find((f) => /^NEXUS copy .*\.nxsafe$/.test(f));
await q.evaluate(async ([name, bytes]) => { const t = new DataTransfer(); t.items.add(new File([Uint8Array.from(atob(bytes), (c) => c.charCodeAt(0))], name)); window.dispatchEvent(new DragEvent('drop', { dataTransfer: t, bubbles: true, cancelable: true })); }, [copyFile, fs.readFileSync(path.join(STICK, copyFile)).toString('base64')]);
await q.getByTestId('drop-copy').click();
ok('a copy let go anywhere is brought to Settings, and asks for its password', await soon(async () => (await q.getByTestId('copies-word').count()) === 1 && (await q.getByTestId('copies-dialog').innerText()).includes(copyFile), 15000));
await q.getByTestId('copies-word').fill(WORD); await q.getByTestId('copies-look').click();
ok('and it opens', await q.getByTestId('copies-ready').waitFor({ timeout: 20000 }).then(() => true, () => false));
ok('nothing else of the computer is read', await ask(4335, 'copies_open', { path: '/etc/passwd', password: 'x' }).then(() => false, (e) => /Bring this file in/.test(e.message)));

const wrong = sink.filter((l) => !/ERR_CONNECTION|ERR_EMPTY|ERR_ABORTED|WebSocket|\[reqfail\]|\b(403|404)\b|favicon|WebGL|GPU stall|swiftshader|preload CSS|dynamically imported/i.test(l));
ok('no error in the pages', wrong.length === 0, wrong.slice(0, 3).join(' | '));
await b.close();
mine().forEach((pid) => process.kill(pid, 'SIGKILL'));
fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${good} ok, ${bad} failed`);
process.exit(bad ? 1 : 0);
