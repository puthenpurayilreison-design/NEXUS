// Opens every page and presses every button, tab and menu that is there, one after the other. After each press it looks for:
// errors, text cut in the middle, things outside the window, controls on top of each other, dialogs that Escape does not close.
//   node monkey.mjs [theme-mode] [WxH] [page,page]     needs ./nexus demo (made-up data: nothing is really deleted or sent)
import fs from 'fs'; import { launch, MODULES, BASE, setTheme, bendData } from './lib.mjs';
const [tm = 'glassmorphism-dark', size = '1280x800', which = MODULES.join()] = process.argv.slice(2); const [theme, mode] = tm.split('-'); const [W, H] = size.split('x').map(Number);
const OUT = `/tmp/monkey/${tm}-${size}`; fs.mkdirSync(OUT, { recursive: true });
const LEAVE = /^(Minimi|Maximi|Close NEXUS|Restart|Sign in|Quit)/i; const found = new Map(); let presses = 0;
const note = (page, what, how) => { const k = `${page}: ${what}`; if (!found.has(k)) { found.set(k, how); console.log('  FAULT', k, '<-', how); return true; } return false; };
await setTheme(theme, mode); const b = await launch(); const ctx = await b.newContext({ viewport: { width: W, height: H }, isMobile: W < 600, hasTouch: W < 600 });
await ctx.addInitScript(([t, m]) => { if (top !== window) return; localStorage.setItem('nexus.livingart.v1', JSON.stringify({ enabled: false })); window.open = () => null; window.__t = [t, m]; }, [theme, mode]);
// What is wrong with what can be seen now.
const look = () => {
  const out = []; const vis = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return r.width > 1 && r.height > 1 && c.visibility !== 'hidden' && Number(c.opacity) > 0.05 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
  const name = (e) => (e.getAttribute('aria-label') || e.textContent || e.className || e.tagName).toString().trim().replace(/\s+/g, ' ').slice(0, 50);
  const scrolls = (e) => { for (let p = e.parentElement; p; p = p.parentElement) { const c = getComputedStyle(p); if (/auto|scroll|hidden|clip/.test(c.overflowX + c.overflowY) && p !== document.body) return p; } return null; };
  if (document.documentElement.scrollWidth > innerWidth + 1) out.push(`the page is wider than the window by ${document.documentElement.scrollWidth - innerWidth}px`);
  const top = [...document.querySelectorAll('[role="dialog"]')].filter(vis).at(-1) ?? document;
  for (const e of top.querySelectorAll('button, a, h1, h2, h3, h4, label, small, strong, p, span, li, td, th, input')) {
    if (!vis(e) || e.closest('[aria-hidden="true"], svg, canvas, .sr-only')) continue; const c = getComputedStyle(e); const own = [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
    if (own && e.tagName !== 'INPUT') {
      // Cut without the three dots, or with them but without a title to read the rest.
      if (e.scrollWidth > e.clientWidth + 2 && e.clientWidth > 0 && /hidden|clip/.test(c.overflowX) && c.textOverflow !== 'ellipsis' && !/mask/.test(c.maskImage)) out.push(`text cut: "${name(e)}"`);
      if (e.scrollHeight > e.clientHeight + 4 && /hidden|clip/.test(c.overflowY) && c.webkitLineClamp === 'none' && e.clientHeight > 0) out.push(`text cut below: "${name(e)}"`);
      if (parseFloat(c.fontSize) < 10.5) out.push(`text too small (${c.fontSize}): "${name(e)}"`);
      if (/undefined|NaN|\[object|Infinity|null%/.test(e.textContent) && !e.closest('pre, code, textarea')) out.push(`nonsense text: "${name(e)}"`);
    }
    const r = e.getBoundingClientRect(); if (/BUTTON|A|INPUT/.test(e.tagName) && !scrolls(e) && (r.right > innerWidth + 1 || r.left < -1)) out.push(`outside the window: "${name(e)}"`);
  }
  const bs = [...top.querySelectorAll('button, a[href], input, select')].filter((e) => vis(e) && !e.closest('[aria-hidden="true"]')).map((e) => [e, e.getBoundingClientRect()]);
  for (let i = 0; i < bs.length; i += 1) { const [e, r] = bs[i]; if (r.top < 0 || r.bottom > innerHeight || r.left < 0 || r.right > innerWidth) continue; if (e.tagName === 'BUTTON' && !name(e)) out.push(`button without a name: ${e.className}`);
    for (let j = i + 1; j < bs.length; j += 1) { const [f, s] = bs[j]; if (e.contains(f) || f.contains(e) || e.matches('.nc-open') || f.matches('.nc-open') || /* a card that is one button, with its menu above */ /Put it away|Going on/.test(name(e) + name(f)) || getComputedStyle(e).position === 'fixed' || getComputedStyle(f).position === 'fixed' || scrolls(e) !== scrolls(f)) continue; const x = Math.min(r.right, s.right) - Math.max(r.left, s.left), y = Math.min(r.bottom, s.bottom) - Math.max(r.top, s.top); if (x > 6 && y > 6 && x * y > 0.3 * Math.min(r.width * r.height, s.width * s.height) && e.tagName !== 'INPUT' && f.tagName !== 'INPUT' && e.parentElement !== f.parentElement) out.push(`on top of each other: "${name(e)}" and "${name(f)}"`); } }
  return [...new Set(out)];
};
for (const page of which.split(',')) {
  const p = await ctx.newPage(); if (process.env.HARD) await bendData(p, process.env.HARD); const err = []; p.on('pageerror', (e) => err.push(`error: ${String(e.message).slice(0, 160)}`)); p.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|WebSocket|net::/.test(m.text())) err.push(`console: ${m.text().slice(0, 160)}`); }); p.on('dialog', (d) => d.dismiss()); p.on('filechooser', () => undefined);
  const no = []; p.on('response', async (r) => { if (!/api\/rpc/.test(r.url())) return; const j = await r.json().catch(() => null); if (j && !j.ok) no.push([r.request().postDataJSON()?.cmd, j.error?.message ?? '']); });
  const open = async () => { await p.goto(`${BASE}/?theme=${theme}&mode=${mode}&n=${presses}#${page}`); await p.waitForTimeout(1100); };
  const buttons = () => p.evaluate(() => { for (const e of document.querySelectorAll('[data-monkey]')) delete e.dataset.monkey; const top = [...document.querySelectorAll('[role="dialog"], [role="menu"], [role="listbox"]')].filter((e) => e.getClientRects().length).at(-1); const root = top ?? document.querySelector('main') ?? document.body; return [...root.querySelectorAll('button, [role="tab"], [role="menuitem"], [role="option"], [role="switch"], summary, select')].filter((e) => { const r = e.getBoundingClientRect(); return r.width > 2 && r.height > 2 && !e.disabled && !e.closest('[aria-hidden="true"], [inert]'); }).map((e, i) => { e.dataset.monkey = String(i); return [(e.getAttribute('aria-label') || e.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 44), !!top]; }); });
  const check = async (how) => { for (const w of [...(await p.evaluate(look).catch(() => [])), ...err.splice(0)]) if (note(page, w, how)) await p.screenshot({ path: `${OUT}/${page}-${found.size}.jpg`, type: 'jpeg', quality: 80 }).catch(() => undefined); };
  const where = () => p.evaluate(() => [...document.querySelectorAll('[aria-current="page"]')].map((e) => e.textContent.trim()).join()).catch(() => ''); await open(); const home = await where(); await p.evaluate(([t, m]) => { document.documentElement.dataset.nexusTheme ??= t; }, [theme, mode]); await check('opened'); const done = new Set(); let path = [];
  for (let n = 0; n < 90; n += 1) {
    const list = await buttons().catch(() => []); const i = list.findIndex(([t]) => !LEAVE.test(t) && !done.has(`${path.join('>')}|${t}`));
    if (i < 0) { if (!path.length && !list[0]?.[1]) break; await p.keyboard.press('Escape'); await p.waitForTimeout(350); path = []; if ((await buttons().catch(() => []))[0]?.[1]) { await p.keyboard.press('Escape'); await p.waitForTimeout(300); } if ((await buttons().catch(() => []))[0]?.[1]) { note(page, `Escape does not close it`, list[0]?.[0] ?? ''); await open(); } continue; }
    const [t, inside] = list[i]; if (!inside) path = []; done.add(`${path.join('>')}|${t}`); presses += 1; no.length = 0;
    await p.locator(`[data-monkey="${i}"]`).first().click({ timeout: 1500, noWaitAfter: true }).catch((e) => { if (/intercepts pointer/.test(e.message)) note(page, `cannot be pressed, something is over it: "${t}"`, [...path, t].join(' > ')); });
    await p.waitForTimeout(260);
    // It was refused by the engine: is that written anywhere?
    if (no.length) { const [cmd, why] = no[0]; const said = await p.waitForFunction((w) => { const t = document.body.innerText; return t.includes(w.slice(0, 40)) || /did not work|could not|cannot|not (be|there|work|possible)|failed|try again/i.test(t); }, why, { timeout: 1500 }).then(() => true).catch(() => false); if (!said && !/^(cleaner_places|window_info|phone_status)$/.test(cmd)) note(page, `${cmd} was refused and nobody says it`, [...path, t].join(' > ')); }
    await check([...path, t].join(' > ')); const now = await buttons().catch(() => []); if (now[0]?.[1] && !inside) path = [t];
    if ((await where()) !== home) { await open(); path = []; }
  }
  console.log(`${page}: ${done.size} pressed`); await p.close();
}
await b.close(); console.log(`${presses} presses, ${found.size} faults (${tm}, ${size})`); process.exit(found.size ? 1 : 0);
