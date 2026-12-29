// Every widget of Home in each of the sizes it is offered in, and in its smallest one, empty and full: nothing is cut by its edge, nothing goes
// out of it, nothing lies on something else, and its own words (not a name one gave) are never shortened. The sizes are read from kinds.tsx.
//   node faces.mjs [theme-mode] [kinds]        on the demo; SHOTS=folder keeps the pictures; ANY=1 every size a hand can give them, too
import fs from 'node:fs'; import path from 'node:path'; import { launch, setTheme, rpc, BASE } from './lib.mjs'; import { mock } from './look.mjs';
const [tm = 'nexus-dark', only = ''] = process.argv.slice(2), [t, m] = tm.split('-'); let good = 0, bad = 0;
const ok = (v, what, x = '') => { v ? good++ : bad++; console.log(v ? '  ok  ' : '  FAIL', what, v ? '' : x); };
const file = ['../application/frontend/src', '../../application/frontend/src'].map((x) => path.resolve(import.meta.dirname, x, 'modules/home/kinds.tsx')).find((x) => fs.existsSync(x)), src = fs.readFileSync(file, 'utf8');
const S = 8, known = { S, SM: [2, S], WI: [4, S], LA: [4, 2 * S], FINE: S, ART: [[4, S], [6, 13], [8, 20]], k: (id, label, topic, icon, text, first, rest) => ({ id, first, least: [2, S], sizes: [[2, S], [4, S], [4, 2 * S]], ...rest }) };
const KINDS = new Function('known', `with (known) { return [${src.split('export const KINDS: Kind[] = [')[1].split('\n];')[0]}] }`)(new Proxy(known, { has: () => true, get: (o, n) => (n === Symbol.unscopables ? undefined : o[n]) }));
const at = (h, n = 0) => { const d = new Date(); d.setDate(d.getDate() + n); d.setHours(h, 0, 0, 0); return d; }, day = (n) => at(12, n).toLocaleDateString('sv-SE');
/** What can be chosen for a widget, with little and with much in it. */
const FULL = {
  clock: [{ face: 'dial' }, { face: 'dial', zone: 'America/New_York' }, { zone: 'America/Argentina/Buenos_Aires' }], weather: [{ place: { name: 'Ravenna', region: 'Emilia-Romagna', country: 'Italy', lat: 44.4, lon: 12.2 } }],
  timetable: [{ days: 5, hours: Array.from({ length: 6 }, (_, i) => [`${String((new Date().getHours() + i) % 24).padStart(2, '0')}:00`, `${String((new Date().getHours() + i + 1) % 24).padStart(2, '0')}:00`]), rows: ['Matematica', 'Scienze e tecnologie applicate', 'Inglese', 'Diritto', 'Fisica', 'Ed. fisica'].map((x) => Array(6).fill(x)) }],
  world: [{ zones: ['Europe/London', 'America/New_York'] }, { zones: ['Europe/London', 'America/New_York', 'Asia/Kolkata', 'Asia/Tokyo', 'America/Sao_Paulo', 'Pacific/Auckland'] }], progress: [{ what: 'year' }],
  todo: [{ items: ['Maths ex. 5', 'Bring back the book of the library before it closes for the holidays', 'Call grandma', 'Physics', 'Bread', 'Milk', 'Bus card', 'Gym bag'].map((text, i) => ({ id: `t${i}`, text, done: i > 5, due: i < 4 ? day(i - 1) : undefined })) }],
  next: ['n1', 'n2', 'n3', 'n4', 'n5', 'n8'].map((pick) => ({ pick })), ring: [{ pick: 'n4' }, { pick: 'n1' }],
  note: [{ title: 'Shopping', text: 'Bread, milk, eggs\nand a very long line that has to go on the next one without going out of the note\n'.repeat(4) }], metric: [{ part: 'gpu' }, { part: 'ram' }, { part: 'disk' }], processes: [{ by: 'memory' }], tools: [{ tools: ['media'] }, { tools: ['media', 'ai', 'converter', 'vault', 'qr', 'images-pdf', 'downloads', 'cleaner'] }],
};
/** Looked at from inside: what is cut, what is outside, what is shortened. */
const look = () => {
  const out = [];
  for (const card of document.querySelectorAll('.hw-tile[data-widget] :is(.hw-card, .hw-panel)')) {
    const tile = card.closest('.hw-tile'), id = tile.dataset.widget, edge = card.getBoundingClientRect(), say = (what, el, more = '') => out.push([id, `${what} "${(el.innerText ?? el.getAttribute?.('aria-label') ?? el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40)}"${more}`]);
    const scrolls = (e) => { for (let p = e; p && p !== card; p = p.parentElement) if (/auto|scroll/.test(getComputedStyle(p).overflowY)) return true; return false; }, shows = (e) => e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    // What is left out whole (a line there is no room for) is not cut.
    const left = (e, r) => { for (let p = e; p && p !== card.parentElement; p = p.parentElement) if (/hidden|clip/.test(getComputedStyle(p).overflowX)) { const q = p.getBoundingClientRect(); if (r.left >= q.right - 1 || r.right <= q.left + 1 || r.top >= q.bottom - 1 || r.bottom <= q.top + 1) return true; } return false; };
    for (const e of card.querySelectorAll('button, .nx-tile, .hx-dial, .hx-ring, input')) { if (!shows(e) || scrolls(e.parentElement) || e.matches('.hx') /* the whole card is one button */) continue; const r = e.getBoundingClientRect(); if (r.width < 2 || left(e.parentElement, r)) continue; const by = Math.max(edge.left - r.left, r.right - edge.right, edge.top - r.top, r.bottom - edge.bottom); if (by > 1.5) say('outside by ' + Math.round(by), e); }
    // The drawings are whole too: the cake with its candles, the reel, the rings, the plane; and the number stands inside its ring.
    for (const e of card.querySelectorAll('.nc-cake, .nc-balloon, .nc-reel, .nc-rings, .nc-plane, .nc-sun, .hw-ring > div')) { const r = e.getBoundingClientRect(), by = Math.max(edge.left - r.left, r.right - edge.right, edge.top - r.top, r.bottom - edge.bottom); if (r.width > 1 && by > 2) say(`the drawing ${e.getAttribute('class') ?? 'ring'} is cut by ${by.toFixed(0)}`, e); }
    // A dial and a ring are round.
    for (const e of card.querySelectorAll('.hx-dial, .hx-ring, .hw-ring > div, .nx-aring')) { const r = e.getBoundingClientRect(); if (r.width > 1 && Math.abs(r.width - r.height) > 1.5) say(`${e.className} is an egg, ${r.width.toFixed(0)} by ${r.height.toFixed(0)}`, e); }
    for (const e of card.querySelectorAll('.hw-ring > div > span > b')) { const r = e.getBoundingClientRect(), q = e.closest('div').getBoundingClientRect(); if (r.width > q.width * 0.77) say('larger than its ring', e); }
    const walk = document.createTreeWalker(card, NodeFilter.SHOW_TEXT), boxes = [];
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      const e = n.parentElement; if (!n.textContent.trim() || !shows(e) || e.closest('.sr-only, svg, [aria-hidden="true"]') || scrolls(e)) continue; const c = getComputedStyle(e), g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect(); if (r.width < 2 || r.height < 2 || left(e, r)) continue;
      // A column so narrow that a word goes on in the next line ("Phy" / "sics").
      for (const w of n.textContent.matchAll(/[\p{L}\p{N}][\p{L}\p{N}°%:]{1,13}/gu)) { const q = document.createRange(); q.setStart(n, w.index); q.setEnd(n, w.index + w[0].length); if (new Set([...q.getClientRects()].filter((x) => x.width > 0).map((x) => Math.round(x.top / 4))).size > 1) { say(`the word "${w[0]}" is broken in`, e); break; } }
      // The letters themselves, not the empty part of the line above and below them.
      const px = parseFloat(c.fontSize), mid = (r.top + r.bottom) / 2, box = { l: r.left, r: r.right, t: r.height > px * 2 ? r.top + 2 : mid - px * 0.4, b: r.height > px * 2 ? r.bottom - 2 : mid + px * 0.42 };
      const dots = e.scrollWidth > e.clientWidth + 1 && c.textOverflow === 'ellipsis', lines = c.webkitLineClamp !== 'none' && e.scrollHeight > e.clientHeight + 2; if (dots) { box.r = Math.min(box.r, e.getBoundingClientRect().right); if (e.closest('.home-app, .home-tile, .home-head, .home-vault, .home-traffic, .hx-gone, .hx-world, .hx-focus, .hx-top, .hx-blank, .hx-month > .hx-note, .hx-study small, .hx-metric, .hx-tools')) say('shortened', e); }
      // Cut by something around it, too: a line pressed flat by its neighbours.
      for (let p = e; p && p !== card; p = p.parentElement) if (/hidden|clip/.test(getComputedStyle(p).overflowY) && !lines) { const q = p.getBoundingClientRect(), more = Math.max(box.b - q.bottom, q.top - box.t); if (more > 1.5) { say(`cut from above or below by ${more.toFixed(0)}`, e); break; } }
      const by = Math.max(edge.left + 3 - box.l, box.r - edge.right + 3, edge.top + 3 - box.t, box.b - edge.bottom + 3); if (by > 0.5 && !lines) say(`cut or on the edge by ${by.toFixed(0)}`, e);
      if (!lines && !n.parentElement.closest('.nx-roll')) boxes.push([box, e]);
    }
    // The small signs too: a number stood on the icon of its title.
    for (const g of card.querySelectorAll('svg')) { const r = g.getBoundingClientRect(); if (r.width < 9 || r.width > 40 || r.height > 40 || !shows(g) || scrolls(g.parentElement) || left(g.parentElement, r) || g.closest('.hx-dial, .nx-ring, .hx-tools, .home-app')) continue; boxes.push([{ l: r.left + 2, r: r.right - 2, t: r.top + 2, b: r.bottom - 2 }, g]); }
    for (let i = 0; i < boxes.length; i += 1) for (let j = i + 1; j < boxes.length; j += 1) { const [a, e] = boxes[i], [b, f] = boxes[j]; if (e === f || e.contains(f) || f.contains(e)) continue; const x = Math.min(a.r, b.r) - Math.max(a.l, b.l), y = Math.min(a.b, b.b) - Math.max(a.t, b.t); if (x > 2 && y > 2) say('on top of each other', e, ` and "${(f.innerText ?? f.getAttribute('class') ?? '').trim().slice(0, 30)}"`); }
  }
  return out;
};
await setTheme(t, m, { reduced_motion: true }); const b = await launch(), wanted = KINDS.filter((x) => x.id !== 'art' && x.id !== 'photo' && (!only || only.split(',').includes(x.id))); let shown = 0;
/** What is going on, for the block that shows it: long names, a percentage, one that waits. */
const going = ['Il ponte sul mare, seconda versione con i sottotitoli in quattro lingue', 'compito.docx', 'vacanze 2026.zip', 'ubuntu-26.04-desktop-amd64.iso'].map((title, i) => ({ id: `j${i}`, module: ['media', 'converter', 'compressor', 'downloads'][i], title, status: i === 2 ? 'waiting' : 'running', phase: ['downloading', 'converting', 'waiting', 'downloading'][i], progress_pct: [43.2, null, null, 88][i], speed_bps: i ? null : 8.4e6, eta_secs: i ? null : 74, cover_path: null, thumbnail_url: null, started_at: new Date(Date.now() - 4e4).toISOString(), can_cancel: true }));
// In a large window, and in a small one with small widgets: the same eight rows are 177 pixels high, or 140. The blocks as wide as the page also in a very large one.
for (const [width, size] of [[1440, 'normal'], [1180, 'small'], [1920, 'normal']]) for (const kind of wanted) {
  if (width === 1920 && !kind.own) continue;
  // A block as wide as the page is as high as what is in it: only its width is free.
  const free = process.env.ANY ? [0, 1, 2, 3, 4, 6].flatMap((a) => (kind.own ? [0] : [0, 2, 4, 8, 13]).map((c) => [kind.least[0] + a, kind.own ? kind.first[1] : kind.least[1] + c])).filter(([w, h]) => w <= Math.min(12, kind.most?.[0] ?? 12) && h <= (kind.most?.[1] ?? 40)) : [];
  const sizes = [...new Map([kind.least, ...kind.sizes, kind.first, ...free].map((x) => [x.join(), x])).values()].sort((a, z) => a[1] - z[1]), items = [], names = new Map(); let y = 0;
  for (const options of [{}, ...(FULL[kind.id] ?? [])]) { let x = 0, tall = 0; for (const [w, h] of sizes) { if (x + w > 12) { x = 0; y += tall; tall = 0; } const id = `q${items.length}`; items.push({ id, kind: kind.id, x, y, w, h, own_w: 0, own_h: 0, skin: '', tint: '', options }); names.set(id, `${w}×${h}${Object.keys(options).length ? ` with ${JSON.stringify(options).slice(0, 34)}` : ''}`); x += w; tall = Math.max(tall, h); } y += tall; }
  const home = { pages: [{ id: 'p1', name: 'Home', icon: 'home', items, tidy: false, way: 'fit', look: { size } }], at: 'p1' };
  const p = await (await b.newContext({ viewport: { width, height: Math.min(process.env.ANY ? 16000 : 6000, 420 + y * 19) } })).newPage(), errs = []; p.on('pageerror', (e) => errs.push(e.message)); await mock(p, { home_get: () => ({ home, old: null, dir: '' }), ...(kind.id === 'downloads' ? { activity: () => ({ items: going, link: null, settled: [] }) } : {}) });
  await p.goto(`${BASE}/?${kind.id}#home`); await p.locator('.hw-tile[data-widget]').nth(items.length - 1).waitFor({ timeout: 15000 }); await p.waitForTimeout(1500); await p.addStyleTag({ content: 'body > div[style*="z-index:9999"]{display:none!important}' });
  // What is wrong too early (heights still being measured on a slow computer) is right a moment later.
  let wrong = await p.evaluate(look); if (wrong.length) { await p.waitForTimeout(2500); wrong = await p.evaluate(look); } shown += items.length; ok(!wrong.length && !errs.length, `${kind.id}, ${size}${width > 1500 ? ', very large window' : ''}: ${items.length} of them`, `\n         ${[...new Set(wrong.map(([id, what]) => `${names.get(id)}: ${what}`)), ...errs].slice(0, process.env.ANY ? 40 : 14).join('\n         ')}`);
  if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await p.locator('.hw-grid').screenshot({ path: `${process.env.SHOTS}/${kind.id}-${tm}-${size}.jpg`, type: 'jpeg', quality: 84 }).catch(() => undefined); } await p.context().close();
}
ok(only || shown > 250, `${shown} widgets looked at`); await rpc('settings_reset'); await b.close(); console.log(`\n${good} ok, ${bad} failed`); process.exitCode = bad ? 1 : 0;
