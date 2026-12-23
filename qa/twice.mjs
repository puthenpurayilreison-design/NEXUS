// A double click, or a second click while the engine is still busy, must not do things twice. Every button of every page is pressed twice
// in a row while the answers come late; the same request that makes, sends or deletes something may leave only once.
//   BASE=http://127.0.0.1:4175 node twice.mjs [page,page]
import { launch, MODULES, BASE, setTheme } from './lib.mjs';
const which = (process.argv[2] ?? MODULES.join()).split(','); await setTheme('nexus', 'dark'); const b = await launch(); let bad = 0, pressed = 0;
const MAKES = /create|enqueue|send|save|upsert|import|download|install|export|generate|delete|remove|clear|reset|restore|execute|empty|merge|split|compress|start|run|zip|initialize|duplicate|add|new_code|retry|refresh|scan$/; const FINE = /^(settings_save|qr_generate|media_sponsor|tempnumber_|ai_save_config|count_prefs)/;
for (const m of which) {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: 'reduce' }); const p = await c.newPage(); let log = null; p.on('dialog', (d) => d.dismiss().catch(() => {})); p.on('filechooser', () => {});
  await p.route('**/api/rpc', async (r) => { const q = r.request().postDataJSON() ?? {}; if (log && MAKES.test(q.cmd) && !FINE.test(q.cmd)) { log.push(`${q.cmd} ${JSON.stringify(q.args ?? {})}`); await new Promise((d) => setTimeout(d, 900)); } return r.continue().catch(() => {}); });
  const open = async () => { await p.goto('about:blank'); await p.goto(`${BASE}/#${m}`); await p.waitForTimeout(1100); }; await open();
  const names = await p.evaluate(() => [...document.querySelectorAll('main button')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 4 && r.top > 40 && r.bottom < innerHeight && !e.disabled && getComputedStyle(e).pointerEvents !== 'none' && !e.closest('[inert]'); }).map((e, i) => e.dataset.testid || `${(e.getAttribute('aria-label') || e.innerText).trim().replace(/\s+/g, ' ').slice(0, 40)}`));
  // First step: the button itself. Second: what it opened, its main button.
  for (const n of [...new Set(names)].filter(Boolean)) { await open(); const find = () => p.evaluateHandle((x) => [...document.querySelectorAll('main button')].find((e) => (e.dataset.testid || (e.getAttribute('aria-label') || e.innerText).trim().replace(/\s+/g, ' ').slice(0, 40)) === x), n); const e = (await find()).asElement(); if (!e) continue; log = []; pressed += 1;
    await e.dblclick({ timeout: 1500, delay: 20 }).catch(() => {}); await p.waitForTimeout(300); await (await find()).asElement()?.click({ timeout: 500 }).catch(() => {}); await p.waitForTimeout(250); const told = (l) => { const seen = {}; for (const x of l) seen[x] = (seen[x] ?? 0) + 1; return Object.entries(seen).filter(([, k]) => k > 1); };
    for (const [x, k] of told(log)) { bad += 1; console.log(`  FAIL ${m} "${n}": ${k} times ${x.slice(0, 160)}`); } log = null;
    const d = await p.evaluate(() => { const d = [...document.querySelectorAll('[role="dialog"], [role="menu"]')].at(-1); return d ? [...d.querySelectorAll('button:not([disabled])')].map((e, i) => i).slice(0, 9) : []; });
    for (const i of d) { await open(); const a = (await find()).asElement(); if (!a) break; await a.click({ timeout: 1500 }).catch(() => {}); await p.waitForTimeout(450); const h = (await p.evaluateHandle((i) => [...([...document.querySelectorAll('[role="dialog"], [role="menu"]')].at(-1)?.querySelectorAll('button:not([disabled])') ?? [])][i], i)).asElement(); if (!h) continue; const label = await h.evaluate((e) => (e.getAttribute('aria-label') || e.innerText).trim().slice(0, 30)); log = []; pressed += 1; await h.dblclick({ timeout: 1000, delay: 20 }).catch(() => {}); await p.waitForTimeout(450); for (const [x, k] of told(log)) { bad += 1; console.log(`  FAIL ${m} "${n}" › "${label}": ${k} times ${x.slice(0, 160)}`); } log = null; } }
  await c.close();
}
await b.close(); console.log(`${pressed} buttons pressed twice, ${bad} failed`); process.exit(bad ? 1 : 0);
