// Converter and Compressor, the scissors: a piece of a film, smaller, faster, turned; several files as one; a GIF; a photo turned and
// made smaller; and "at most so many MB". Everything through the page, and every result measured with ffprobe.
import fs from 'fs'; import path from 'path'; import os from 'os'; import { execFileSync } from 'child_process';
import { launch, rpc, BASE, setTheme, soon, watch } from './lib.mjs';
let good = 0, bad = 0;
const ok = (v, m, x = '') => { v ? good++ : bad++; console.log(`  ${v ? 'ok  ' : 'FAIL'} ${m}`, v ? '' : x); };
const box = fs.mkdtempSync(path.join(process.env.ODD_DIR ?? os.tmpdir(), 'nexus-clip-')); fs.chmodSync(box, 0o755); const at = (n) => path.join(box, n);
const ff = (...a) => execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...a]);
const probe = (f) => { const v = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-show_chapters', '-of', 'json', f])); const s = v.streams.find((x) => x.codec_type === 'video'); return { secs: Number(v.format.duration), w: s?.width, h: s?.height, sound: v.streams.some((x) => x.codec_type === 'audio'), chapters: v.chapters.map((c) => c.tags?.title), size: Number(v.format.size), codec: s?.codec_name }; };
ff('-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=9', '-f', 'lavfi', '-i', 'sine=f=440:d=9', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30', at('gita al mare.mp4'));
ff('-f', 'lavfi', '-i', 'testsrc=s=480x480:r=25:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', at('partenza.mkv'));
ff('-f', 'lavfi', '-i', 'sine=f=300:d=6', at('uno.mp3')); ff('-f', 'lavfi', '-i', 'sine=f=600:d=3', at('due.wav'));
ff('-f', 'lavfi', '-i', 'mandelbrot=s=1200x800:r=1', '-frames:v', '1', '-q:v', '2', at('foto.jpg'));
await setTheme('nexus', 'dark');
const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1360, height: 900 } }); const p = await ctx.newPage(); const errs = []; watch(p, errs); const t = (x) => p.getByTestId(x);
fs.mkdirSync('s-clip', { recursive: true });
const open = async (page, ...files) => { await p.goto(`${BASE}/?c=${Math.random()}#${page}`); await t(`${page}-dropzone-input`).setInputFiles(files.map(at)); await soon(async () => !(await p.locator('.fw-thumb-ring').count())); };
/** Presses the button and waits for the newest job to end. */
const run = async (list, button) => { const old = new Set((await rpc(list)).map((j) => j.id)); await t(button).click(); return soon(async () => (await rpc(list)).find((j) => !old.has(j.id) && /completed|failed|cancel/.test(j.status)), 120000); };
const near = (a, b, by = 0.25) => Math.abs(a - b) <= by;

console.log('# A piece of a film');
await open('converter', 'gita al mare.mp4');
await t('converter-cut').click(); await t('clip-strip').waitFor();
ok(await p.locator('.reel-pictures img').count() >= 10, 'the strip shows the film');
ok(/0:09/.test(await t('clip-long').innerText()), 'and how long it is', await t('clip-long').innerText());
await t('clip-from-text').fill('0:02'); await t('clip-from-text').press('Enter'); await t('clip-to-text').fill('5,5'); await t('clip-to-text').press('Enter');
ok(await soon(async () => /0:03.5/.test(await t('clip-long').innerText())), 'the times can be written, also with a comma', await t('clip-long').innerText());
await t('clip-to').focus(); await p.keyboard.press('Shift+ArrowLeft'); await p.keyboard.press('ArrowRight'); await p.keyboard.press('ArrowRight');
ok(await t('clip-to').getAttribute('aria-valuetext') === '0:04.7', 'the handles answer to the arrows', await t('clip-to').getAttribute('aria-valuetext'));
// Where the handle stands when it stands: on a slow computer it was still on its way after the arrows, and the hand closed beside it.
const stands = async (e) => { for (let was = await e.boundingBox(), i = 0; ; i += 1) { await p.waitForTimeout(150); const now = await e.boundingBox(); if (i > 40 || Math.abs(now.x - was.x) < 0.3) return now; was = now; } };
const strip = await t('clip-strip').boundingBox(), hand = await stands(t('clip-to'));
await p.mouse.move(hand.x + 6, hand.y + 30); await p.mouse.down(); await p.mouse.move(strip.x + strip.width * (6 / 9), hand.y + 30, { steps: 5 }); await p.mouse.up();
ok(await soon(async () => near(Number(await t('clip-to').getAttribute('aria-valuenow')), 6, 0.2)), 'and to the hand', await t('clip-to').getAttribute('aria-valuenow'));
await t('clip-to-text').fill('0:06'); await t('clip-to-text').press('Enter');
await t('clip-size').selectOption('240'); await t('clip-speed').selectOption('2'); await t('clip-even').click(); await t('clip-play').click(); await p.waitForTimeout(500);
const film = await p.evaluate(() => { const v = document.querySelector('.reel-screen video'); return v ? { rate: v.playbackRate, at: v.currentTime, going: !v.paused } : null; });
ok(film && film.rate === 2 && film.at >= 1.9 && film.at <= 6.1, 'the piece plays as it will be', JSON.stringify(film));
await p.screenshot({ path: 's-clip/film.png' });
await t('clip-save').click();
ok(await soon(async () => /0:02 to 0:06, 240p, 2× speed, even loudness/.test(await t('held-file').innerText())), 'the row says what will happen', await t('held-file').innerText());
ok(await t('converter-target-select').getAttribute('data-value') === 'mp4', 'and the film stays an MP4');
let j = await run('converter_list', 'converter-start-btn'); let q = probe(j.output_path);
ok(j.status === 'completed' && near(q.secs, 2) && q.w === 426 && q.h === 240 && q.sound, 'a piece, smaller and twice as fast', JSON.stringify([j.error_msg, q]));

console.log('# Turned, silent, as a GIF');
await open('converter', 'partenza.mkv');
await t('converter-cut').click(); await t('clip-strip').waitFor(); await t('clip-turn').click(); await t('clip-to-text').fill('1'); await t('clip-to-text').press('Enter'); await t('clip-save').click();
await t('converter-target-select').click(); await t('format-gif').click();
ok(!(await t('clip-editor').isVisible().catch(() => false)), 'a piece is chosen already: the scissors do not open again');
j = await run('converter_list', 'converter-start-btn'); const gif = fs.readFileSync(j.output_path ?? '/dev/null');
ok(j.status === 'completed' && gif.subarray(0, 4).toString() === 'GIF8' && (gif.toString('latin1').match(/\x21\xf9\x04/g) ?? []).length > 5, 'a GIF that moves', JSON.stringify([j.status, j.error_msg]));

console.log('# Several as one');
await open('converter', 'gita al mare.mp4', 'partenza.mkv');
await t('converter-way-one').click(); await p.getByLabel('partenza.mkv earlier').click();
ok(await soon(async () => /^1\s+/.test(await t('held-file').first().innerText()) && /partenza/.test(await t('held-file').first().innerText())), 'the order can be changed', await t('held-file').first().innerText());
await t('converter-cut').nth(1).click(); await t('clip-strip').waitFor();
ok(!(await t('clip-speed').count()), 'of each piece only the beginning and the end');
await t('clip-from-text').fill('6'); await t('clip-from-text').press('Enter'); await t('clip-save').click();
await p.screenshot({ path: 's-clip/join.png' });
j = await run('converter_list', 'converter-start-btn'); q = probe(j.output_path);
ok(j.status === 'completed' && near(q.secs, 7, 0.3) && q.w === 480 && q.h === 480 && q.sound && q.chapters.join() === 'partenza,gita al mare', 'two films as one, in the shape of the longer, with a chapter for each', JSON.stringify([j.error_msg, q]));
await open('converter', 'uno.mp3', 'due.wav'); await t('converter-way-one').click();
j = await run('converter_list', 'converter-start-btn'); q = probe(j.output_path);
ok(j.status === 'completed' && near(q.secs, 9, 0.2) && /uno and 1 more( \(\d+\))?\.mp3$/.test(j.output_path), 'two sounds as one', JSON.stringify([j.error_msg, j.output_path, q]));

console.log('# A photo');
await open('converter', 'foto.jpg'); await t('converter-cut').click(); await t('clip-size').selectOption('800'); await t('clip-turn').click(); await p.screenshot({ path: 's-clip/photo.png' }); await t('clip-save').click();
ok(/800 pixels, turned/.test(await t('held-file').innerText()), 'the row says it', await t('held-file').innerText());
j = await run('converter_list', 'converter-start-btn'); q = probe(j.output_path);
ok(j.status === 'completed' && q.w === 533 && q.h === 800 && /\.jpg$/.test(j.output_path), 'turned and smaller, still a JPG', JSON.stringify([j.error_msg, q]));

console.log('# At most so many MB');
await open('compressor', 'gita al mare.mp4', 'foto.jpg'); await t('preset-fit').click(); await t('fit-20').click();
ok(await t('fit-20').getAttribute('aria-checked') === 'true', 'the usual limits are one click');
await t('fit-own').fill('0,1'); await t('fit-own').press('Enter');
ok(await soon(async () => /under 0.1 MB/.test(await t('compress-mode-desc').innerText())), 'a limit of your own', await t('compress-mode-desc').innerText());
await p.screenshot({ path: 's-clip/fit.png' });
const before = new Set((await rpc('compressor_list')).map((x) => x.id)); await t('compressor-start-btn').click();
const both = await soon(async () => { const l = (await rpc('compressor_list')).filter((x) => !before.has(x.id)); return l.length === 2 && l.every((x) => /completed|failed/.test(x.status)) ? l : null; }, 120000);
ok(both?.every((x) => x.status === 'completed' && fs.statSync(x.output_path).size <= 100000), 'both really fit', JSON.stringify(both?.map((x) => [x.source_name, x.status, x.compressed_bytes, x.error_msg])));
ok(near(probe(both.find((x) => x.category === 'video').output_path).secs, 9), 'and the film is still whole');
await open('compressor', 'foto.jpg'); await t('preset-fit').click(); await t('fit-100').click(); j = await run('compressor_list', 'compressor-start-btn');
ok(j.status === 'completed' && j.compressed_bytes === j.original_bytes && /fits already/.test(j.error_msg), 'what fits already is not made worse', JSON.stringify(j.error_msg));
const noise = errs.filter((w) => !/ERR_(ABORTED|TUNNEL|NAME|INTERNET|ADDRESS|CONNECTION)|accounts\.google|willReadFrequently|MEDIA_ERR/.test(w));
ok(!noise.length, 'nothing wrong in the console', noise.slice(0, 4).join(' · '));
await b.close(); fs.rmSync(box, { recursive: true, force: true });
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
