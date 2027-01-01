// ./nexus demo: the real pages with made-up answers. Needs only Node: no Rust, no Windows.
// Answers: qa/demo_data.mjs (mail, numbers, TV, chat), qa/demo_around.mjs (copies, screens, power), qa/fakepc.mjs (the PC), qa/demo_answers.json (the rest).
import fs from 'fs';
import http from 'http';
import path from 'path';
import { createHash } from 'crypto';
import { fileURLToPath } from 'url';
import { full } from '../qa/demo_data.mjs';
import { snapshot, startup, runs, health } from '../qa/fakepc.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'application/frontend/web-bundle');
const kept = JSON.parse(fs.readFileSync(path.join(root, 'qa/demo_answers.json'), 'utf8'));
// Cargo/npm use three fields, the desktop version has four. Never show the
// version of the old recording in About when serving a newer bundle.
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'application/frontend/package.json'), 'utf8'));
kept.app_info.version = version.replace(/^1\.0\./, '1.0.0.');
const defaultSettings = structuredClone(kept.settings_get);
const port = Number(process.env.PORT || 4173);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', png: 'image/png', webp: 'image/webp', svg: 'image/svg+xml', woff2: 'font/woff2', json: 'application/json', ico: 'image/x-icon' };
const GB = 1024 ** 3;
const drives = [['C:\\', 931, 604], ['D:\\', 1863, 1402]].map(([m, t, u]) => ({ mount_point: m, fs_type: 'NTFS', total_bytes: t * GB, used_bytes: u * GB, available_bytes: (t - u) * GB, used_pct: (100 * u) / t }));

let look = { n: 0, what: '', state: '', stage: '', done: 0, of: 0, looked: 0, rows: [], places: [], defender: '', defender_why: '', more: false, online: true, began: 0, ended: null };
const answers = {
  virus_now: () => look, virus_stop: () => look, virus_clear: () => (look = { ...look, what: '', state: '', rows: [], places: [] }), virus_key: () => ({ there: false, defender: true }),
  virus_sweep: () => (look = { ...look, what: 'pc', state: 'done', looked: 214, defender: 'clean', places: [['running', 181], ['startup', 9], ['tasks', 64], ['services', 212], ['hooks', 5], ['temp', 340], ['downloads', 58], ['appdata', 71], ['browsers', 6]].map(([id, looked]) => ({ id, state: 'done', looked, odd: 0, why: '' })) }),
  vault_files_list: () => ({ things: [], damaged: 0 }),
  ...full,
  settings_change: (a) => (kept.settings_get = { ...kept.settings_get, ...a }),
  settings_save: (a) => (kept.settings_get = { ...kept.settings_get, ...(a.settings ?? a) }),
  settings_reset: () => (kept.settings_get = structuredClone(defaultSettings)),
  window_keys: (a) => (kept.settings_get = { ...kept.settings_get, hotkey: a.keys }),
  window_send_to: (a) => (kept.settings_get = { ...kept.settings_get, send_to: a.on }),
  dashboard_overview: () => ({ ...kept.dashboard_overview, system: snapshot() }),
  analyzer_snapshot: () => snapshot(),
  analyzer_startup_apps: () => startup,
  analyzer_list_benchmarks: () => runs,
  analyzer_diagnostics: () => ({ ...health, generated_at: new Date().toISOString() }),
  cleaner_scan: () => ({ ...kept.cleaner_scan, drives }),
};
const BADGE = '<div style="position:fixed;right:14px;bottom:14px;z-index:9999;padding:6px 12px;border-radius:99px;background:#101828;color:#fff;font:600 12px system-ui;pointer-events:none;opacity:.85">Demo, made-up data</div>';

const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  const json = (o, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
  if (url.pathname.endsWith('/api/health')) return json({ status: 'ok', service: 'NEXUS', build: 'demo' });
  if (url.pathname.endsWith('/api/rpc')) {
    let body = '';
    req.on('data', (d) => (body += d));
    return req.on('end', () => {
      let q = {};
      try { q = JSON.parse(body); } catch { /* empty */ }
      const f = answers[q.cmd];
      if (f) return json({ ok: true, data: f(q.args ?? {}) });
      if (q.cmd in kept) return json({ ok: true, data: kept[q.cmd] });
      console.log('not in the demo:', q.cmd);
      return json({ ok: false, error: { code: 'DEMO', message: 'This is the demo with made-up data. The real program does this.' } });
    });
  }
  if (url.pathname.includes('/api/')) return json({ ok: url.pathname.endsWith('heartbeat') }, url.pathname.endsWith('heartbeat') ? 200 : 404);
  const want = path.normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
  let file = path.join(web, want);
  if (!file.startsWith(web) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    if (path.extname(want)) { res.writeHead(404); return res.end(); }
    file = path.join(web, 'index.html');
  }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file).slice(1)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
  if (!file.endsWith('index.html')) return fs.createReadStream(file).pipe(res);
  const page = fs.readFileSync(file, 'utf8');
  return res.end(process.env.NO_BADGE ? page : page.replace('</body>', `${BADGE}</body>`));
});
server.on('upgrade', (req, socket) => {
  const key = createHash('sha1').update(`${req.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${key}\r\n\r\n`);
  socket.on('error', () => undefined);
});
server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(`NEXUS demo on port ${port}`));
