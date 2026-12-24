import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
export const { chromium } = require('playwright');
export const BASE = process.env.BASE || 'http://127.0.0.1:4173';
export const MODULES = ['home','ai','analyzer','count','media','transfers','converter','compressor','images-pdf','security','imgworkshop','vault','cleaner','settings','live','tempmail','tempnumber','qr','downloads'];
export async function rpc(cmd, args = {}) {
  const r = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(cmd + ': ' + JSON.stringify(j.error));
  return j.data;
}
export async function setTheme(theme_id, theme, extra = {}) {
  const s = await rpc('settings_get');
  return rpc('settings_save', { ...s, theme_id, theme, ...extra });
}
/** SLOW=8: every page on a processor eight times slower, like the worst computer of GitHub. A test that waits for a time instead of
 *  for what should happen fails here first, and not at the end of a release. */
const slow = (b) => { const rate = Number(process.env.SLOW ?? 0); if (!rate) return b; const make = b.newContext.bind(b); b.newContext = async (o) => { const c = await make(o); const page = c.newPage.bind(c); c.newPage = async () => { const p = await page(); await (await c.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate }); return p; }; return c; }; return b; };
/** What should be there, looked at until it is, eight seconds at most: a slow computer needs longer, and a real mistake never comes right.
 *  A look that fails (a file that is being renamed, a button that is being drawn again) is a look too early; the last one is told. */
export const soon = async (f, ms = 8000) => { const end = Date.now() + ms; for (;;) { let v, why = null; try { v = await f(); } catch (e) { why = e; } if (v || Date.now() > end) { if (why) throw why; return v; } await new Promise((r) => setTimeout(r, 120)); } };
export async function launch(opts = {}) {
  return slow(await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(opts.args || [])] }));
}
export function watch(page, sink) {
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') sink.push(`[${m.type()}] ${m.text().slice(0, 260)}`); });
  page.on('pageerror', (e) => sink.push(`[pageerror] ${String(e).slice(0, 300)}`));
  page.on('requestfailed', (r) => { if (!/favicon/.test(r.url())) sink.push(`[reqfail] ${r.url().slice(0, 140)} ${r.failure()?.errorText}`); });
  page.on('response', (r) => { if (r.status() >= 400) sink.push(`[http ${r.status()}] ${r.url().slice(0, 140)}`); });
}
// Pictures are only for looking at: a slow machine must not fail the test because of one.
export function softShots(page) {
  const shoot = page.screenshot.bind(page);
  page.screenshot = (o) => shoot(o).catch((e) => console.log(`     (no picture: ${String(e).split('\n')[0]})`));
}

// The answers of the engine, bent on their way to the page: right but awkward. kind: long | rtl | empty | big
const TEXT = /^(title|name|filename|label|subject|from_name|address|author|preview|note|place|model|provider_name|original_name|source_name|item_name|channel|group|payload|text|playlist_name|display_name|description|message|error_msg|username|cast|overview)$/;
const NUM = /bytes$|^count$|_count$|^total$|speed_bps|size$/;
const bend = (kind, k, v) => {
  if (typeof v === 'string' && TEXT.test(k) && v.length < 400) {
    const ext = /\.[a-z0-9]{2,4}$/i.exec(v)?.[0] ?? '';
    if (kind === 'long') return `${v.replace(ext, '')}_${'NomeLunghissimoSenzaSpaziCheNonFinisceMai'.repeat(3)}${ext}`;
    if (kind === 'rtl') return `${'مرحبا بالعالم 🙂👨‍👩‍👧‍👦 '.repeat(2)}${v}`;
    if (kind === 'empty') return k === 'filename' || k === 'name' ? v : '';
  }
  if (typeof v === 'number' && kind === 'big' && NUM.test(k)) return /bytes|size|speed/.test(k) ? 987654321098765 : 1234567;
  return v;
};
const walk = (kind, x, k = '') => (Array.isArray(x) ? x.map((y) => walk(kind, y, k)) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([a, b]) => [a, b && typeof b === 'object' ? walk(kind, b, a) : bend(kind, a, b)])) : bend(kind, k, x));
const SKIP = /^(settings_|app_info|converter_formats|window_info|vault_status|media_engine_status|ai_status|ai_get_config|phone_)/;
export const bendData = (page, kind) => page.route('**/api/rpc', async (r) => { const q = r.request().postDataJSON() ?? {}; const a = await r.fetch().catch(() => null); if (!a) return r.abort().catch(() => {}); const j = await a.json().catch(() => null); if (!j?.ok || SKIP.test(q.cmd ?? '')) return r.fulfill({ response: a }).catch(() => {}); return r.fulfill({ response: a, json: { ...j, data: walk(kind, j.data) } }).catch(() => {}); });
