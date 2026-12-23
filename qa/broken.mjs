// Every page when the engine does not help: it refuses everything, answers after seconds, says nothing useful, dies and comes back.
//   BASE=http://127.0.0.1:4175 node broken.mjs [refuse|slow|hollow|gone] [page,page]      pictures in ./broken/
import fs from 'fs'; import { launch, MODULES, BASE, setTheme } from './lib.mjs';
const [only = '', which = MODULES.join()] = process.argv.slice(2); fs.mkdirSync('broken', { recursive: true }); await setTheme('nexus', 'dark'); const b = await launch(); let bad = 0; const say = (w) => { bad += 1; console.log('  FAIL', w); };
const seen = (p) => p.evaluate(() => { const m = document.querySelector('main') ?? document.body; const t = m.innerText.replace(/\s+/g, ' ').trim(); return { n: t.length, busy: Boolean(m.querySelector('[aria-busy="true"], .nx-skeleton, [class*="skeleton"], [class*="spin"], [role="progressbar"], [class*="wait"], [class*="load"]')), broke: /This page stopped/i.test(t), raw: (t.match(/\bNaN\b|\bundefined\b|\[object |Infinity|Invalid Date|TypeError|Cannot read|is not a function|Failed to fetch|Unexpected token|RPC_ERROR/g) ?? []).slice(0, 3), toasts: [...document.querySelectorAll('.nx-toast, [role="alert"], [role="status"]')].map((x) => x.innerText.trim().replace(/\s+/g, ' ').slice(0, 90)).filter(Boolean).slice(0, 4), t: t.slice(0, 130) }; });
const SETUP = { refuse: 1, slow: 1, gone: 1, ...(only === 'hollow' ? { hollow: 1 } : {}) };
for (const kind of Object.keys(SETUP).filter((k) => !only || k === only)) for (const m of which.split(',')) {
  const c = await b.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: 'reduce' }); const p = await c.newPage(); const errs = []; p.on('pageerror', (e) => errs.push(e.message.slice(0, 160))); let on = kind !== 'gone';
  await p.route('**/api/**', async (r) => { const q = /rpc/.test(r.request().url()) ? r.request().postDataJSON()?.cmd ?? '' : ''; if (!on || /^(settings_get|app_info)$/.test(q)) return r.continue().catch(() => {});
    if (kind === 'refuse') return r.fulfill({ json: { ok: false, error: { code: 'INTERNAL_ERROR', message: 'The disk is full. Free some space, then try again.' } } });
    if (kind === 'slow') { await new Promise((d) => setTimeout(d, 6000)); return r.continue().catch(() => {}); }
    if (kind === 'hollow') return r.fulfill({ json: { ok: true, data: null } });
    return r.abort('connectionrefused'); });
  if (kind === 'gone') await p.routeWebSocket(/.*/, (ws) => { if (on) ws.close(); else ws.connectToServer(); }).catch(() => {});
  await p.goto(`${BASE}/?broken=${kind}#${m}`); await p.waitForTimeout(kind === 'slow' ? 1500 : 1900); if (kind === 'gone') { on = true; await p.waitForTimeout(5000); }
  const s = await seen(p); await p.screenshot({ path: `broken/${kind}-${m}.png` }).catch(() => {});
  // The reason must be on the screen, not under its edge, on every page that lives of what the engine says.
  if (kind === 'refuse' && /^(home|analyzer|count|transfers|vault|cleaner|tempmail|tempnumber|downloads|live|qr)$/.test(m) && !(await p.evaluate(() => [...document.querySelectorAll('p, small, span, div, li, section')].some((e) => [...e.childNodes].some((n) => n.nodeType === 3 && /The disk is full/.test(n.textContent)) && ((r) => r.width > 0 && r.top >= 0 && r.bottom <= innerHeight)(e.getBoundingClientRect()))))) say(`${kind} ${m}: nobody says why`);
  if (s.broke) say(`${kind} ${m}: the page broke`); if (s.raw.length) say(`${kind} ${m}: says ${s.raw}`); if (s.n < 25 && !s.busy) say(`${kind} ${m}: blank (${s.t})`); for (const e of new Set(errs)) say(`${kind} ${m}: error ${e}`); if (process.env.SHOW) console.log(kind, m, s.n, s.busy, s.toasts.join(' / '), '|', s.t.slice(0, 80));
  if (kind === 'gone') { on = false; await p.waitForTimeout(6500); const a = await seen(p); await p.screenshot({ path: `broken/back-${m}.png` }).catch(() => {}); if (a.broke || a.n < 25) say(`${kind} ${m}: does not come back (${a.t})`); }
  await c.close();
}
await b.close(); console.log(`${which.split(',').length} pages, ${bad} failed`); process.exit(bad ? 1 : 0);
