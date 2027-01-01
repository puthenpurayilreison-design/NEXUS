import { createRequire } from 'module';
const require = createRequire('/opt/npm-tools/node_modules/');
export const { chromium } = require('playwright');
export const BASE = process.env.BASE || 'http://127.0.0.1:4173';
export const MODULES = ['home','ai','analyzer','count','media','transfers','converter','compressor','images-pdf','security','imgworkshop','vault','virus','cleaner','settings','live','tempmail','tempnumber','qr','downloads'];
export async function rpc(cmd, args = {}) {
  const r = await fetch(BASE + '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ cmd, args }) });
  const j = await r.json();
  if (!j.ok) throw new Error(cmd + ': ' + JSON.stringify(j.error));
  return j.data;
}
/** THEME_ID=glassmorphism: every test in this theme, whatever it asks for. A window of glass is another box for what is in it. */
export async function setTheme(theme_id, theme, extra = {}) {
  const s = await rpc('settings_get'); theme_id = process.env.THEME_ID || theme_id;
  return rpc('settings_save', { ...s, theme_id, theme, ...extra });
}
/** SLOW=8: every page on a processor eight times slower, like the worst computer of GitHub. A test that waits for a time instead of
 *  for what should happen fails here first, and not at the end of a release. */
const slow = (b) => { const rate = Number(process.env.SLOW ?? 0); if (!rate) return b; const make = b.newContext.bind(b); b.newContext = async (o) => { const c = await make(o); const page = c.newPage.bind(c); c.newPage = async () => { const p = await page(); await (await c.newCDPSession(p)).send('Emulation.setCPUThrottlingRate', { rate }); return p; }; return c; }; return b; };
/** What should be there, looked at until it is, eight seconds at most: a slow computer needs longer, and a real mistake never comes right.
 *  A look that fails (a file that is being renamed, a button that is being drawn again) is a look too early; the last one is told. */
export const soon = async (f, ms = 8000) => { const end = Date.now() + ms; for (;;) { let v, why = null; try { v = await f(); } catch (e) { why = e; } if (v || Date.now() > end) { if (why) throw why; return v; } await new Promise((r) => setTimeout(r, 120)); } };
/** A shader that the graphics card refuses draws nothing and stops nobody: when three.js 0.188 took a function away, the wolf of
 *  Living Art was no longer there and every test was content. The browser says it in the console: with it, any test ends red. */
const refused = new Set();
process.on('exit', () => { if (refused.size) { console.log(`  FAIL a shader that the graphics card refuses: ${[...refused].join(', ')}`); process.exitCode = 1; } });
const shaders = (b) => { const make = b.newContext.bind(b); b.newContext = async (o) => { const c = await make(o); c.on('console', (m) => { if (/program not valid/.test(m.text())) refused.add((m.page()?.url() ?? '?').replace(BASE, '')); }); return c; }; return b; };
export async function launch(opts = {}) {
  return shaders(slow(await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true, args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(opts.args || [])] })));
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

/**
 * Takes every slider that is seen on the page now into the hand, pulls it a little and lets it go: each must become a drop of glass where
 * the hand is, go with it, and be gone at the end. Gives back what was wrong, and how many there were.
 * The list is taken once, by identity, of the sliders truly present: one in a settings section that is already on its way out
 * (aria-hidden while its successor stands beside it) is a picture of where you were, not a slider to take; it is declared
 * disappeared by name, with its section, and not counted as taken. A slider that was truly present and then disappears is
 * declared disappeared and is wrong: nothing here navigates, so it had no business going. Every slider on the list is
 * accounted for at the end (taken, disappeared, or disabled): the count after is never fewer than the count before.
 */
export async function everyDrop(p, within = 'body') {
  const wrong = [], names = [], all = p.locator(within).locator('input[type="range"]:visible, [role="slider"]:visible');
  const listed = await all.evaluateAll((els) => {
    document.querySelectorAll('[data-every-drop]').forEach((e) => e.removeAttribute('data-every-drop'));
    const out = [];
    for (const e of els) {
      const name = e.getAttribute('aria-label') || e.dataset.testid || e.className, sec = e.closest('.st-section');
      if (sec?.getAttribute('aria-hidden') === 'true') {
        // Legit only while the section that replaced it is standing there; hidden with no successor is a slider taken away.
        const successor = [...document.querySelectorAll('.st-section')].some((s) => s !== sec && s.getAttribute('aria-hidden') !== 'true');
        out.push({ name, section: sec.querySelector('h2')?.textContent ?? '', ...(successor ? { leaving: true } : { gone: true }) });
        continue;
      }
      e.dataset.everyDrop = String(out.length);
      out.push({ name, section: sec?.querySelector('h2')?.textContent ?? '' });
    }
    return out;
  });
  const drop = () => p.evaluate(() => { const d = document.querySelector('.nx-drop'), r = d.getBoundingClientRect(), s = getComputedStyle(d); return { on: d.hasAttribute('data-on'), x: r.x + r.width / 2, y: r.y + r.height / 2, o: Number(s.opacity), f: s.backdropFilter, held: document.querySelectorAll('[data-held]').length }; });
  const gold = await p.evaluate(() => document.documentElement.dataset.nexusTheme === 'gold');
  let accounted = 0;
  for (let i = 0; i < listed.length; i += 1) {
    const { name, section, gone, leaving } = listed[i], where = section ? ` in ${section}` : '';
    if (leaving) { accounted += 1; console.log(`     (${name}: disappeared${where}, its section was already on its way out and the next one stands in its place)`); continue; }
    if (gone) { accounted += 1; wrong.push(`${name}: disappeared${where}, hidden with no section in its place`); continue; }
    const el = p.locator(`[data-every-drop="${i}"]`);
    // Asked of the document, not of the locator: a locator waits for its element to come back, and a disappeared one never does.
    const present = () => p.evaluate((k) => { const e = document.querySelector(`[data-every-drop="${k}"]`); if (!e) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && getComputedStyle(e).visibility !== 'hidden'; }, i).catch(() => false);
    if (!(await present())) { accounted += 1; wrong.push(`${name}: disappeared${where} while it was truly present`); continue; }
    if (await p.evaluate((k) => document.querySelector(`[data-every-drop="${k}"]`)?.matches(':disabled, [aria-disabled="true"]') ?? true, i).catch(() => true)) { accounted += 1; continue; }
    await el.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {}); await p.waitForTimeout(120);
    const r = await el.boundingBox({ timeout: 5000 }).catch(() => null);
    if (!r) { accounted += 1; wrong.push((await present()) ? `${name}: it cannot be measured${where}` : `${name}: disappeared${where} while it was truly present`); continue; }
    // A handle that moves itself is taken in its middle; a rail a little beside it.
    const small = r.width < 60, x0 = r.x + r.width * (small ? 0.5 : 0.35), y0 = r.y + Math.min(r.height / 2, 160), x1 = small ? x0 + (x0 > 700 ? -40 : 40) : r.x + r.width * 0.65;
    // The controls over a film are away until the mouse moves.
    if (!(await soon(async () => { await p.mouse.move(x0 + 5, y0); await p.mouse.move(x0, y0); return p.evaluate(([x, y]) => Boolean(document.elementFromPoint(x, y)?.closest('input[type="range"], [role="slider"], .iw-compare, .fw-compare')), [x0, y0]); }, 5000))) { accounted += 1; wrong.push(`${name}: it cannot be reached with the mouse`); continue; }
    names.push(name); await p.mouse.move(x0 + 3, y0); await p.mouse.move(x0, y0); await p.waitForTimeout(250); await p.mouse.down(); let d;
    if (!(await soon(async () => { d = await drop(); return d.on && d.o > 0.95 && (gold || /url\(/.test(d.f)); }, 6000))) wrong.push(`${name}: no drop ${JSON.stringify(d)}`);
    const step = await el.evaluate((e) => (e.tagName === 'INPUT' ? Number(e.step || 1) / (Number(e.max || 100) - Number(e.min || 0) || 1) : 0.05)).catch(() => 0.05), room = 16 + (small ? 14 : Math.min(60, step * r.width));
    await soon(async () => { d = await drop(); return Math.abs(d.x - x0) <= room; }, 1500);
    if (Math.abs(d.x - x0) > room) wrong.push(`${name}: the drop is ${Math.round(d.x - x0)} px from the hand`);
    await p.mouse.move((x0 + x1) / 2, y0, { steps: 5 }); await p.mouse.move(x1, y0, { steps: 5 });
    if (!(await soon(async () => { d = await drop(); return d.on && Math.abs(d.x - x1) <= room; }, 3000))) wrong.push(`${name}: it does not go with the hand, ${Math.round(d.x - x1)} px`);
    await p.mouse.up(); if (!(await soon(async () => { d = await drop(); return !d.on && d.o < 0.02 && !d.held; }, 5000))) wrong.push(`${name}: it stays after the hand is gone ${JSON.stringify(d)}`);
    accounted += 1;
  }
  if (accounted < listed.length) wrong.push(`only ${accounted} of the ${listed.length} sliders listed were accounted for`);
  return { n: names.length, names, wrong, listed: listed.length, accounted };
}

/** The theme on a page of the demo, through its own menu: an address with ?theme= does nothing, and a test that trusted it only ever saw one theme. */
export async function wear(p, theme, mode) {
  // A slow machine may take a while to answer a click; the theme worn at the end is still checked exactly below.
  await p.getByTestId('topbar-theme-picker-btn').click({ timeout: 60000 });
  await p.getByTestId(`topbar-select-theme-${theme}`).click({ timeout: 60000 });
  await p.keyboard.press('Escape');
  const now = () => p.evaluate(() => [document.documentElement.dataset.nexusTheme, document.documentElement.dataset.theme].join(' '));
  await p.waitForTimeout(500);
  if (!(await now()).endsWith(mode)) { await p.getByRole('button', { name: /^Switch to .* appearance/ }).click(); await p.waitForTimeout(700); }
  if ((await now()) !== `${theme} ${mode}`) throw new Error(`asked for ${theme} ${mode}, the page wears ${await now()}`);
}
