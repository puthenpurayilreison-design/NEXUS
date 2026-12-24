// Every command of the engine with bad values: letters that take more than one byte, huge and negative numbers, wrong kinds,
// files that are not there, broken files. An error with words is fine; a crash ("panicked", INTERNAL_ERROR, no answer) is not.
//   node engine_fuzz.mjs <engine log> [part of a command's name]      BASE: an engine with a throwaway NEXUS_DATA_DIR and HOME
import fs from 'fs'; import path from 'path';
const BASE = process.env.BASE || 'http://127.0.0.1:4199'; const [log, only = ''] = process.argv.slice(2);
const lib = fs.readFileSync(process.env.LIB || '../application/backend/nexus-core/src/lib.rs', 'utf8'); const from = lib.indexOf('pub async fn dispatch('); const src = lib.slice(from);
const arms = [...src.matchAll(/^ {12}("[a-z_0-9]+"(?:\s*\|\s*"[a-z_0-9]+")*)\s*=>/gm)]; const cmds = [];
arms.forEach((m, i) => { const body = src.slice(m.index, arms[i + 1]?.index ?? m.index + 4000); const keys = [...body.matchAll(/(?:args\s*(?:\.get\("|\[")|need\(&args, ")([a-z_]+)"/g)].map((x) => x[1]); for (const c of m[1].matchAll(/"([a-z_0-9]+)"/g)) cmds.push([c[1], [...new Set(keys)]]); });
// Not asked for: what opens windows of the system, downloads programs or stops this very engine.
const SKIP = /^(open_|analyzer_open|media_install|analyzer_run_benchmark|cleaner_show|program_end|program_close|netspeed_start)/;
const dir = '/tmp/fz/files'; fs.mkdirSync(dir + '/vuota', { recursive: true }); const f = (n, b) => (fs.writeFileSync(path.join(dir, n), b), path.join(dir, n));
const files = [f('vuoto.pdf', ''), f('rotto.pdf', '%PDF-1.7\n1 0 obj<</Type/Catalog/Pages 2 0 R>>\nendobj\ntrailer<</Root 1 0 R>>'), f('rotta.png', Buffer.from('89504e470d0a1a0a0000000d49484452ffffffffffffffff0806000000', 'hex')), f('rotto.zip', 'PK\x03\x04aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'), f('perché è così 😀.txt', 'àèìòù — “ciao” 漢字\n'.repeat(50)), f('rotto.mp4', 'ftypisom' + 'x'.repeat(300)), f('rotto.docx', 'PK'), f('rotto.csv', '"a,b\n1;2;\0\n'), f('rotto.jpg', Buffer.from('ffd8ffe000104a46494600', 'hex')), dir + '/vuota', '/nowhere/film.mov', '/dev/null'];
const TEXT = ['', ' ', '\0', 'é', '────', 'ẞİ漢字😀', '😀'.repeat(300), 'a'.repeat(70000), '../../etc/passwd', '#é1234', '=?utf-8?Q?=', '%F0%9F%98', 'https://', 'http://127.0.0.1:9/x', 'https://é.example/😀?a=%ZZ', '-1', '2026-13-45', '{"a":', '<b>&amp;', 'NaN', ...files];
const NUM = [0, -1, 1, 0.5, 1e308, -1e308, 9007199254740993, 18446744073709551615, 4294967296, 2147483648, 255, 256]; const OTHER = [null, true, false, [], {}, [null], ['é', ''], [{}], files];
const up = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cmd":"app_info","args":{}}' }).then((r) => r.ok).catch(() => false); if (!up) { console.log('No engine at ' + BASE); process.exit(2); }
let calls = 0; let t0 = Date.now(); const bad = new Map();
const size = () => fs.statSync(log).size;
async function call(cmd, args) {
  if (++calls % 2500 === 0) { const w = 61000 - (Date.now() - t0); if (w > 0) await new Promise((r) => setTimeout(r, w)); t0 = Date.now(); }
  const before = size(); let r; let text = '';
  try { r = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }), signal: AbortSignal.timeout(25000) }); text = await r.text(); r = JSON.parse(text); } catch (e) { r = { ok: false, error: { code: e.name === 'TimeoutError' ? 'SLOW' : 'NO_ANSWER', message: String(e.cause ?? e) + text.slice(0, 80) } }; }
  if (r.ok) never.delete(cmd); else if (never.get(cmd) !== undefined && !never.get(cmd)) never.set(cmd, `${r.error?.message ?? ''}`.slice(0, 120));
  if (r.error === 'RATE_LIMITED') { await new Promise((x) => setTimeout(x, 21000)); return call(cmd, args); }
  const grown = size() > before ? fs.readFileSync(log, 'utf8').slice(-3000) : ''; const panic = /panicked at/.test(grown) && size() > before ? grown.match(/panicked at[^\n]*\n[^\n]*/g)?.at(-1) : '';
  const code = r.error?.code ?? ''; const inside = /Something went wrong inside/.test(r.error?.message ?? '');
  if (panic || inside || code === 'NO_ANSWER' || code === 'SLOW') { const k = `${cmd}: ${panic || code}`.replace(/\n/g, ' '); if (!bad.has(k)) { bad.set(k, JSON.stringify(args).slice(0, 300)); console.log('  FAIL', k, '<-', bad.get(k)); } }
  return r;
}
const guess = (type) => (/string|path/i.test(type) ? 'x' : /sequence/.test(type) ? [] : /bool/.test(type) ? true : /map|struct/.test(type) ? {} : /option/.test(type) ? null : 1);
// Learns the shape of what a command wants from its own complaints.
async function shape(cmd, keys) {
  const args = Object.fromEntries(keys.map((k) => [k, 'x']));
  for (let i = 0; i < 40; i += 1) {
    const m = (await call(cmd, args)).error?.message ?? ''; let x;
    if ((x = m.match(/missing field `([^`]+)`/))) { if (x[1] in args) { const o = args[x[1]]; if (typeof o === 'object') break; } args[x[1]] = 'x'; last = x[1]; continue; }
    if ((x = m.match(/invalid type: [^,]*, expected (.+?)(?: at |$)/)) && last && !tried.has(last + x[1])) { tried.add(last + x[1]); args[last] = guess(x[1]); continue; }
    if ((x = m.match(/unknown variant `[^`]*`, expected (?:one of )?`([^`]+)`/)) && last) { args[last] = x[1]; continue; }
    break;
  }
  return args;
}
const never = new Map(); let last = ''; const tried = new Set();
for (const [cmd, keys] of cmds) {
  if (SKIP.test(cmd) || !cmd.includes(only)) continue; last = keys.at(-1) ?? ''; tried.clear(); never.set(cmd, ''); const base = await shape(cmd, keys);
  for (const v of [null, [], 'é', 7]) await call(cmd, v);
  const net = /^(media_inspect|media_download|media_batch|tempmail|tempnumber|live_playlist_import|live_channel_|ai_chat|ai_load|ai_inspect|downloads_enq|transfers_send)/.test(cmd);
  for (const k of Object.keys(base)) { const vals = net ? [...TEXT.slice(0, 13), -1, 1e308, null, [], {}] : [...TEXT, ...NUM, ...OTHER]; for (let i = 0; i < vals.length; i += 6) await Promise.all(vals.slice(i, i + 6).map((v) => call(cmd, { ...base, [k]: v }))); }
}
const alive = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"cmd":"app_info","args":{}}' }).then((r) => r.json()).then((r) => r.ok).catch(() => false);
console.log(`${calls} calls to ${cmds.length} commands, ${bad.size} crashes; the engine ${alive ? 'still answers' : 'IS GONE'}`); if (process.env.NEVER) for (const [k, v] of never) console.log('  never said yes:', k, '|', v); process.exit(bad.size || !alive ? 1 : 0);
