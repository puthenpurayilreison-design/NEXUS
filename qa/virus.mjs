// Virus Total: files, a folder and this computer, with a VirusTotal, a CIRCL and a Windows Defender that stand in for the real ones and keep what they were asked.
import fs from 'fs'; import http from 'http'; import path from 'path';
import { launch, rpc, BASE, setTheme, soon, watch } from './lib.mjs';
let good = 0, bad = 0; const is = (v, m, x = '') => { v ? good++ : bad++; console.log(`  ${v ? 'ok  ' : 'FAIL'} ${m}`, v ? '' : x); };
const S = `${process.cwd()}/s-virus`; fs.rmSync(S, { recursive: true, force: true }); fs.mkdirSync(S, { recursive: true });
const heard = []; const KEY = 'c'.repeat(64), known = new Map();
const srv = http.createServer((q, r) => {
  const all = []; q.on('data', (c) => all.push(c)); q.on('end', () => {
    const body = Buffer.concat(all).toString('latin1'), say = (code, v) => { r.writeHead(code, { 'content-type': 'application/json' }); r.end(JSON.stringify(v ?? {})); };
    heard.push(`${q.method} ${q.url}${body ? ` ${body.length}${/Secret|segreto/i.test(body.slice(0, 400)) ? ' NAMED' : ''}` : ''}`);
    if (q.url.startsWith('/circl/')) return say(404);
    if (q.headers['x-apikey'] !== KEY) return say(401);
    if (q.method === 'POST') return say(200, { data: { id: 'a1' } });
    const engines = (n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`Engine ${i + 1}`, { category: 'malicious', engine_name: `Engine ${i + 1}`, result: `Trojan.Gen.${i}` }]));
    if (q.url.includes('/analyses/')) return say(200, { data: { attributes: { status: 'completed', date: 1798000000, stats: { malicious: 41, suspicious: 1, undetected: 29 }, results: engines(42) } } });
    const k = [...known.entries()].find(([sha]) => q.url.endsWith(sha));
    return k ? say(200, { data: { attributes: { meaningful_name: 'tool.exe', last_analysis_date: 1798000000, last_analysis_stats: { malicious: k[1], suspicious: 0, undetected: 70 - k[1] }, last_analysis_results: engines(k[1]) } } }) : say(404);
  });
}).listen(4193, '127.0.0.1');
const F = path.join(S, 'Roba'); fs.mkdirSync(path.join(F, 'dentro'), { recursive: true });
const exe = (more = '') => Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200), Buffer.from(more)]);
fs.writeFileSync(path.join(F, 'lista.txt'), 'pane e latte'); fs.writeFileSync(path.join(F, 'dentro/fattura.pdf.exe'), exe()); fs.writeFileSync(path.join(F, 'dentro/gioco.exe'), exe('DEFENDERFIND')); fs.writeFileSync(path.join(F, 'signed-tool.exe'), exe('x'));
fs.writeFileSync(path.join(S, 'Secret plan.exe'), exe('nobody knows me')); fs.writeFileSync(path.join(S, 'nota.txt'), 'ciao');
const b = await launch(); const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); const p = await ctx.newPage(); const errs = []; watch(p, errs); const T = (x) => p.getByTestId(x);
const ended = () => soon(async () => (await rpc('virus_now')).state === 'done', 60000), rowsShown = () => T('vx-row').allInnerTexts(), verdict = () => T('vx-verdict').innerText(), detail = () => T('vx-detail').innerText();
await setTheme('nexus', 'dark'); await rpc('virus_clear'); await rpc('virus_key_delete').catch(() => undefined);
try {
  console.log('# A file that holds nothing'); await p.goto(`${BASE}/#virus`); await T('vx-drop').waitFor(); await p.screenshot({ path: `${S}/1-empty.png` });
  await T('vx-drop-input').setInputFiles(path.join(S, 'nota.txt')); await ended(); is(await soon(async () => /Nothing found in 1 file/.test(await verdict())), 'it says that nothing was found, not that it is safe', await verdict()); is(!/\bsafe\b|\bclean\b/i.test(`${await verdict()} ${await detail()}`), 'the word safe is not there');
  is(heard.length === 1 && /^GET \/circl\/lookup\/sha256\/[0-9a-f]{64}$/.test(heard[0]), 'one question, with the fingerprint alone', heard.join(' | '));
  console.log('# Several, with something bad among them'); await T('vx-new').click(); await T('vx-drop').waitFor();
  await T('vx-drop-folder').setInputFiles(F).catch(async () => T('vx-drop-input').setInputFiles(['lista.txt', 'dentro/fattura.pdf.exe', 'dentro/gioco.exe', 'signed-tool.exe'].map((f) => path.join(F, f)))); await ended();
  is(await soon(async () => /2 are dangerous/.test(await verdict())), 'the two bad ones are counted', await verdict()); await soon(async () => (await rowsShown()).length === 4 && !(await rowsShown()).some((x) => !x.trim())); const l = await rowsShown(); is(l.length === 4 && /fattura|gioco/.test(l[0]) && /fattura|gioco/.test(l[1]), 'they stand on top', l.join(' | '));
  await T('vx-row').filter({ hasText: 'fattura' }).click(); is(/pretends to be a \.pdf/.test(await detail()), 'why: it only looks like a PDF'); await T('vx-row').filter({ hasText: 'gioco' }).click(); is(/Calls it Trojan:Win32\/Trial/.test(await detail()), 'Windows Defender has given it a name', await detail());
  await T('vx-row').filter({ hasText: 'signed-tool' }).click(); is(/Signed by Example Software/.test(await detail()) && /More than 70 antiviruses at once, with a free key/.test(await detail()), 'who signed it, and VirusTotal waits for a key'); is((await T('vx-bin').count()) === 0 && (await T('vx-send').count()) === 0, 'nothing to take away, nothing to send'); await p.screenshot({ path: `${S}/2-files.png`, fullPage: true });
  console.log('# The key'); await T('vx-key-open').click(); await T('vx-key-field').fill('abc'); await T('vx-key-save').click(); is(await soon(async () => /64 letters and numbers\. Copy/.test(await T('vx-key').innerText())), 'half a key is refused'); await T('vx-key-field').fill('d'.repeat(64)); await T('vx-key-save').click(); is(await soon(async () => /does not accept this key/.test(await T('vx-key').innerText())), 'a wrong one too, by VirusTotal');
  await T('vx-key-field').fill(KEY); await T('vx-key-save').click(); await T('vx-key').waitFor({ state: 'detached' }); is((await rpc('virus_key')).there, 'the right one is kept'); is(!(await p.content()).includes(KEY), 'and is not in the page');
  console.log('# VirusTotal, asked and sent'); await T('vx-new').click(); await T('vx-drop').waitFor(); heard.length = 0; await T('vx-drop-input').setInputFiles(path.join(S, 'Secret plan.exe')); await ended(); is(await soon(async () => /never seen this file/.test(await detail())), 'VirusTotal does not know it'); is(heard.every((h) => h.startsWith('GET')), 'the file has not left');
  await T('vx-send').click(); is(/cannot be taken back/.test(await p.locator('[role="dialog"], [role="alertdialog"]').last().innerText()), 'before it goes, it is said what that means'); await p.keyboard.press('Escape'); await p.waitForTimeout(400); is(!heard.some((h) => h.startsWith('POST')), 'a no is a no');
  await T('vx-send').click(); await T('vx-yes').click(); is(await soon(async () => /42 of 71 antiviruses say it is bad/.test(await detail()), 20000), 'sent, and the answer comes back', await detail()); is(heard.filter((h) => h.startsWith('POST')).length === 1 && !heard.some((h) => /NAMED/.test(h)), 'once, and without its name', heard.join(' | ')); is(/One is dangerous/.test(await verdict()), 'now it counts as dangerous'); await p.getByRole('button', { name: 'All 42' }).click(); is((await p.locator('.vx-names li').count()) === 42, 'every engine can be read'); await p.screenshot({ path: `${S}/3-virustotal.png`, fullPage: true });
  console.log('# It stays when you go away'); await p.evaluate(() => { location.hash = 'home'; }); await p.waitForTimeout(600); await p.evaluate(() => { location.hash = 'virus'; }); is(await soon(async () => /One is dangerous/.test(await verdict())), 'the last look is still there');
  console.log('# Nobody is asked when you say so'); await T('vx-new').click(); await T('vx-drop').waitFor(); await T('vx-online').click({ force: true }); heard.length = 0; await T('vx-drop-input').setInputFiles(path.join(S, 'Secret plan.exe')); await ended(); is(heard.length === 0, 'not one question', heard.join(' | ')); await T('vx-new').click(); await T('vx-online').click({ force: true });
  console.log('# This computer'); await T('vx-part-pc').click(); is(await soon(async () => (await T('vx-places').locator('li').count()) === 9), 'nine places'); await p.screenshot({ path: `${S}/4-pc.png` }); const bait = '/tmp/foto-vacanze.jpg.exe'; fs.writeFileSync(bait, exe('bait'));
  await T('vx-sweep').click(); is(await soon(async () => (await T('vx-places').locator('li[data-state="looking"]').count()) === 1, 15000), 'you see where it is looking'); is(await ended(), 'it comes to an end'); is(await soon(async () => (await T('vx-places').locator('li[data-state="waiting"], li[data-state="looking"]').count()) === 0), 'it has been everywhere'); is((await T('vx-row').filter({ hasText: 'foto-vacanze' }).count()) === 1, 'the one that was hidden in the temporary folder is found', (await rowsShown()).join(' | ')); await p.screenshot({ path: `${S}/5-pc.png`, fullPage: true });
  await T('vx-row').filter({ hasText: 'foto-vacanze' }).click(); await T('vx-bin').click(); await T('vx-yes').click(); is(await soon(() => !fs.existsSync(bait)), 'with a yes it goes'); is(await soon(async () => /In the Recycle Bin/.test(await detail())), 'and the list says where it is');
  console.log('# In every theme'); for (const th of ['nexus', 'glassmorphism', 'gold', 'classic']) for (const m of ['light', 'dark']) { await setTheme(th, m); await p.reload(); await T('vx-verdict').waitFor(); await p.waitForTimeout(700); await p.screenshot({ path: `${S}/t-${th}-${m}.png` }); }
  await setTheme('nexus', 'dark'); for (const w of [820, 390]) { await p.setViewportSize({ width: w, height: 860 }); await p.waitForTimeout(500); const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); is(wide <= 0, `nothing sticks out at ${w}`, wide); await p.screenshot({ path: `${S}/w-${w}.png`, fullPage: true }); }
  const own = errs.filter((e) => !/favicon|WebGL|GPU stall|ERR_ABORTED/.test(e)); is(own.length === 0, 'the console is quiet', own.slice(0, 4).join(' | '));
} catch (e) { bad++; console.log('  FAIL', String(e).slice(0, 600)); await p.screenshot({ path: `${S}/wrong.png` }); }
await rpc('virus_clear').catch(() => undefined); await rpc('virus_key_delete').catch(() => undefined); await b.close(); srv.close();
console.log(`${good} ok, ${bad} failed`); process.exit(bad ? 1 : 0);
