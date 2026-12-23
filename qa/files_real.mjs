// The converter and the compressor, used like a person would, against the real engine.
import { launch, setTheme, watch, BASE, rpc, soon } from './lib.mjs';
import fs from 'fs'; import path from 'path'; import { execSync } from 'child_process';
let ok = 0, bad = 0; const is = (c, m, x = '') => { if (c) ok++; else { bad++; console.log('FAILED', m, x); } };
const DIR = '/home/claude/qa/ftmp'; fs.rmSync(DIR, { recursive: true, force: true }); fs.mkdirSync(DIR + '/Vacanza/giorno 1', { recursive: true });
const cp = (a, b) => fs.copyFileSync('cv/' + a, path.join(DIR, b));
cp('telefono.jpg', 'Foto al mare (1).jpg'); cp('trasparente.png', 'Logo.png'); cp('duelingue.mkv', 'Film.mkv'); cp('semi.csv', 'voti.csv'); cp('brano.mp3', 'brano.mp3'); fs.writeFileSync(DIR + '/strano.xyz', 'x');
execSync(`ffmpeg -y -v error -f lavfi -i testsrc2=s=1920x1080:d=40:r=30 -f lavfi -i sine=d=40 -c:v libx264 -preset ultrafast -crf 14 -c:a aac "${DIR}/Lungo.mov"`);
cp('foto12.jpg', 'Vacanza/giorno 1/alba.jpg'); cp('foto12.jpg', 'Vacanza/alba.jpg'); fs.writeFileSync(DIR + '/Vacanza/note.txt', 'ciao '.repeat(500)); fs.writeFileSync(DIR + '/Vacanza/.DS_Store', 'x');
const OUT = '/home/claude/qa/conv'; fs.rmSync(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT);
await rpc('converter_clear_history'); await rpc('compressor_clear_history');
await setTheme('nexus', 'dark', { conversion_output_dir: OUT, default_conversion_quality: 'balanced', preserve_metadata: true });
const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 860 } }); const p = await ctx.newPage(); const log = []; watch(p, log);
const T = (id) => p.locator(`[data-testid="${id}"]`);
const rows = () => p.locator('[data-testid="conversion-job"]');
/** `n`: at least so many jobs, the new ones included: an old one alone is not the answer. */
const settled = async (cmd, n = 1) => { for (let i = 0; i < 240; i++) { const l = await rpc(cmd); if (l.length >= n && l.every((j) => !['queued', 'converting', 'compressing'].includes(j.status))) return l; await p.waitForTimeout(250); } throw new Error('never ended'); };
await p.goto(`${BASE}/#converter`); await T('converter-dropzone').waitFor();
// --- choose, pick a format, convert
await T('converter-dropzone-input').setInputFiles(['Foto al mare (1).jpg', 'Logo.png', 'Film.mkv', 'voti.csv', 'strano.xyz'].map((f) => path.join(DIR, f)));
await p.waitForFunction(() => document.querySelector('[data-testid="converter-start-btn"]')?.textContent === 'Convert 5 files');
is((await T('held-file').count()) === 5, 'five files on the bench');
const to = (i) => T('converter-target-select').nth(i).getAttribute('data-value');
is((await to(0)) === 'png' && (await to(1)) === 'jpg' && (await to(2)) === 'mp4' && (await to(3)) === 'pdf' && (await to(4)) === 'zip', 'sensible first formats', [await to(0), await to(1), await to(2), await to(3), await to(4)].join());
is((await T('converter-target-all').count()) === 0, 'no common format for a photo and a table');
await T('converter-target-select').nth(2).click(); await T('format-mp3').click(); await p.waitForTimeout(80); is((await to(2)) === 'mp3', 'a film becomes a song');
await T('converter-target-select').nth(1).click(); await p.keyboard.press('ArrowRight'); await p.keyboard.press('Enter'); { let got = ''; for (let w = 0; w < 25 && got !== 'webp'; w += 1) { await p.waitForTimeout(80); got = await to(1); } is(got === 'webp', 'the sheet works with the keyboard', got); }
is(await p.evaluate(() => document.activeElement?.getAttribute('data-testid') === 'converter-target-select'), 'focus goes back to the button');
// --- leave the page and come back: the list is still there
await p.goto(`${BASE}/#qr`); await p.waitForTimeout(700); await p.goto(`${BASE}/#converter`); await p.waitForTimeout(700); is(await soon(async () => (await T('held-file').count()) === 5), 'the list survives a visit to another page');
await T('converter-start-btn').click(); let l = await settled('converter_list');
is(l.every((j) => j.status === 'completed'), 'all five converted', JSON.stringify(l.map((j) => [j.source_name, j.status, j.error_msg])));
const files = fs.readdirSync(OUT).sort(); is(JSON.stringify(files) === JSON.stringify(['Film.mp3', 'Foto al mare (1).png', 'Logo.webp', 'strano.zip', 'voti.pdf']), 'names without any prefix', files.join(' | '));
await p.waitForFunction(() => document.querySelectorAll('[data-testid="conversion-job"]').length === 5); is((await T('held-file').count()) === 0, 'the bench is empty again');
{ const img = p.locator('[data-testid="conversion-job"]', { hasText: 'Foto al mare (1).png' }).locator('img'); let w = 0; for (let k = 0; k < 40 && !w; k += 1) { w = await img.evaluate((i) => (i.complete ? i.naturalWidth : 0)); if (!w) await p.waitForTimeout(125); } is(w === 300, 'the converted photo is shown upright', w); } // a slow computer loads the picture later
// the last choice is remembered
await T('converter-dropzone-input').setInputFiles([DIR + '/Film.mkv']); await p.waitForTimeout(500); is((await to(0)) === 'mp3', 'the last format is offered again'); 
is((await T('converter-start-btn').textContent()) === 'Convert to MP3', 'the button says what happens');
await p.getByRole('button', { name: 'Remove all' }).click(); await p.waitForTimeout(300);
// look, delete
const song = p.locator('[data-testid="conversion-job"]', { hasText: 'Film.mp3' }); await song.getByRole('button', { name: 'Open', exact: true }).click(); await T('quick-look').waitFor(); await p.waitForTimeout(700); is(await soon(async () => await p.evaluate(() => { const a = document.querySelector('[data-testid="quick-look"] audio'); return a && a.duration > 1; })), 'the song plays inside NEXUS'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
await song.locator('[aria-haspopup="menu"]').click(); await p.getByRole('menuitem', { name: 'Delete the file' }).click(); await p.getByRole('button', { name: 'Delete the file' }).last().click(); await p.waitForTimeout(900); is(await soon(async () => !fs.existsSync(OUT + '/Film.mp3') && (await rows().count()) === 4), 'deleted, and gone from the list');
// --- stop, try again
await T('converter-dropzone-input').setInputFiles([DIR + '/Lungo.mov']); await p.waitForFunction(() => /^Convert/.test(document.querySelector('[data-testid="converter-start-btn"]')?.textContent ?? ''));
await T('converter-target-select').click(); await T('format-webm').click(); await T('converter-start-btn').click(); await p.waitForTimeout(2600);
const long = p.locator('[data-testid="conversion-job"]', { hasText: 'Lungo' }); const txt = await long.locator('small').first().textContent(); is(/MOV to WEBM, \d+ %/.test(txt), 'measured progress', txt);
is(await p.locator('.nx-island').count() > 0, 'the pill in the title bar knows about it');
await long.getByRole('button', { name: /^Stop/ }).click(); await p.waitForTimeout(700); is(/stopped/.test(await long.locator('small').first().textContent()), 'stopped'); is(!fs.readdirSync(OUT).some((f) => f.startsWith('.nexus')), 'nothing half finished stays behind', fs.readdirSync(OUT).join());
await long.getByRole('button', { name: 'Try again' }).click(); await p.waitForTimeout(900); is(await soon(async () => (await long.count()) === 1 && /%|to WEBM/.test(await long.locator('small').first().textContent())), 'runs again in the same place'); await long.getByRole('button', { name: /^Stop/ }).click(); await p.waitForTimeout(500);
// --- by path, pasted
await p.evaluate((t) => { const d = new DataTransfer(); d.setData('text/plain', t); document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, DIR + '/brano.mp3'); await p.waitForTimeout(300); is(await soon(async () => (await T('held-file').count()) === 1), 'a pasted path is a file'); await p.getByRole('button', { name: 'Remove all' }).click(); await p.waitForTimeout(300);
await p.getByRole('button', { name: /Very large file/ }).click(); await T('converter-path-input').fill('/nowhere/film.mov'); await p.keyboard.press('Enter'); await p.waitForTimeout(250); await T('converter-start-btn').click(); await p.waitForTimeout(900);
const miss = p.locator('[data-testid="conversion-job"][data-status="failed"]'); is(/There is no file/.test(await miss.first().textContent()), 'a wrong path says so', await miss.first().textContent());
// --- compressor: a dropped folder becomes one ZIP
await p.goto(`${BASE}/#compressor`); await T('compressor-dropzone').waitFor(); await p.waitForTimeout(600);
await T('compressor-dropzone-folder').setInputFiles(DIR + '/Vacanza'); await p.waitForFunction(() => document.querySelector('[data-testid="compressor-start-btn"]')?.textContent === 'Make the ZIP');
is((await T('compressor-zip-name').inputValue()) === 'Vacanza', 'the ZIP is called like the folder'); await T('compressor-start-btn').click(); let c = await settled('compressor_list');
is(fs.existsSync(OUT + '/Compressed/Vacanza.zip'), 'Vacanza.zip'); const inside = execSync(`unzip -Z1 "${OUT}/Compressed/Vacanza.zip"`).toString().trim().split('\n').sort(); is(inside.join('|') === 'Vacanza/alba.jpg|Vacanza/giorno 1/alba.jpg|Vacanza/note.txt', 'folders stay, junk does not', inside.join('|'));
// --- each file, three strengths, compare
await T('compressor-dropzone-input').setInputFiles([DIR + '/Vacanza/alba.jpg', DIR + '/Film.mkv', DIR + '/brano.mp3']); await p.getByTestId('compress-mode-files').click(); await p.waitForFunction(() => document.querySelector('[data-testid="compressor-start-btn"]')?.textContent === 'Make 2 files smaller');
await T('preset-smallest_size').click(); await T('compressor-start-btn').click(); c = await settled('compressor_list', 3);
const alba = c.find((j) => j.source_name === 'alba.jpg'); is(alba?.status === 'completed' && alba.reduction_pct > 75 && alba.output_path.endsWith('/alba small.jpg'), 'the photo shrinks', JSON.stringify(alba));
await p.waitForFunction(() => document.querySelectorAll('[data-testid="held-file"]').length === 1, null, { timeout: 8000 }).catch(() => undefined); is((await T('held-file').count()) === 1 && (await T('compressor-start-btn').textContent()) === 'Make the ZIP', 'what only fits into a ZIP stays, ready for that'); await p.getByRole('button', { name: 'Remove all' }).click();
is(/saved in/.test(await T('compressor-savings').textContent()), 'the space won is shown');
const card = p.locator('[data-testid="compression-job-card"]', { hasText: 'alba small' }); await card.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await card.locator('[aria-haspopup="menu"]').click(); await p.getByRole('menuitem', { name: 'Compare with the original' }).click(); await T('compare-view').waitFor(); await p.waitForTimeout(900);
// The window grows while it opens, slowly on a slow machine: wait for eight frames without a change.
const still = await p.evaluate(() => new Promise((done) => { const el = document.querySelector('[data-testid="compare-view"]'); const t0 = performance.now(); let last = ''; let same = 0; let frames = 0; const step = () => { const r = el.getBoundingClientRect(); const now = [r.x, r.y, r.width, r.height].map((v) => v.toFixed(1)).join(); same = now === last ? same + 1 : 0; last = now; frames += 1; if ((same >= 8 && [...el.querySelectorAll('img')].every((i) => i.complete)) || performance.now() - t0 > 15000) done(`${frames} frames in ${Math.round(performance.now() - t0)} ms`); else requestAnimationFrame(step); }; step(); })); console.log('    window still after', still);
const box = await T('compare-view').boundingBox(); const at = () => p.evaluate(() => parseFloat(document.querySelector('.fw-compare-line').style.left)); await p.mouse.move(box.x + box.width * 0.5, box.y + 100); await p.mouse.down(); await p.mouse.move(box.x + box.width * 0.2, box.y + 110, { steps: 5 }); await p.mouse.up(); await p.waitForTimeout(400); is(Math.abs((await at()) - 20) < 2, 'the line follows the pointer', await at());
await p.locator('.fw-compare-line input').focus(); await p.keyboard.press('ArrowRight'); is((await at()) > 20.4, 'and the arrow keys', await at());
await p.getByRole('button', { name: 'Look closer' }).click(); await p.waitForTimeout(200); const s1 = await p.evaluate(() => document.querySelector('.fw-compare-layer img').style.transform); is(parseFloat(s1.slice(6)) > 1.5, 'looking closer enlarges both', s1); await p.mouse.move(box.x + box.width * 0.7, box.y + 200); await p.mouse.down(); await p.mouse.move(box.x + box.width * 0.4, box.y + 120, { steps: 5 }); await p.mouse.up(); is(await p.evaluate(() => { const [a, c] = [...document.querySelectorAll('.fw-compare-layer img')]; return a.style.transformOrigin === c.style.transformOrigin && a.style.transformOrigin !== '50% 50%'; }), 'both pictures move together'); await p.keyboard.press('Escape'); await p.waitForTimeout(400);
// --- handed over from Home
await p.goto(`${BASE}/#home`); await p.waitForTimeout(1800); await p.locator('[data-testid="home-intake"] input[type=file]').setInputFiles([DIR + '/Logo.png', DIR + '/Foto al mare (1).jpg']); await p.locator('[data-testid="home-intake-converter-0"]').click(); await p.waitForTimeout(1500); is(await soon(async () => (await T('held-file').count()) === 2), 'files chosen on Home arrive in the converter'); is((await T('converter-target-all').count()) === 1, 'two pictures can go to one format'); await T('converter-target-all').click(); await T('format-webp').click(); is((await to(0)) === 'webp' && (await to(1)) === 'webp', 'all to WEBP'); await p.getByRole('button', { name: 'Remove all' }).click();
console.log(log.filter((l) => !/GL Driver|GPU stall/.test(l)).slice(0, 6).join('\n')); console.log(`${ok} ok, ${bad} failed`); await b.close(); fs.rmSync(DIR, { recursive: true, force: true });
