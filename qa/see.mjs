// What is wrong with what is on the screen now, seen from inside the page: things outside the edge, cut texts, texts one over the other, buttons
// without a name, buttons and letters too small; and where every text, every sign of a button and everything chosen is, for ui_contrast.py to
// measure on the picture.
//   const { out, texts } = await page.evaluate(look);
export const look = () => {
  const out = []; const texts = [];
  /** What is not possible now is dim on purpose. */
  const OFF = '[disabled], [aria-disabled="true"], :disabled, [data-off]:not([data-off="false"])';
  const name = (el) => `${el.tagName.toLowerCase()}.${String(el.className.baseVal ?? el.className).split(' ').slice(0, 3).join('.')}`;
  const W = document.documentElement.clientWidth; const H = window.innerHeight;
  const seen = (el) => { for (let p = el; p; p = p.parentElement) { const s = getComputedStyle(p); if (s.visibility === 'hidden' || s.display === 'none' || +s.opacity < 0.05 || s.clipPath === 'inset(50%)') return false; /* read aloud, not shown */ } return true; };
  const main = document.querySelector('main');
  if (main.scrollWidth > main.clientWidth + 1) out.push(`EDGE main is ${main.scrollWidth - main.clientWidth}px too wide`);
  const scrolls = (el) => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(p).overflowX)) return p; return null; };
  for (const el of document.querySelectorAll('button, a[href], input, select, textarea, [role="button"], [role="switch"], [role="tab"]')) {
    const r = el.getBoundingClientRect(); if (r.width < 1 || !seen(el) || el.closest('[aria-hidden="true"], [inert], [data-paper]') /* a page is as large as one makes it */) continue;
    const label = el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText?.trim() || el.textContent?.trim() /* a row not drawn yet (content-visibility) */ || el.placeholder || el.labels?.[0]?.innerText || el.getAttribute('aria-labelledby') || el.querySelector('img[alt]')?.alt;
    if (!label) out.push(`NAME ${name(el)} at ${Math.round(r.x)},${Math.round(r.y)}`);
    const t = el.labels?.[0]?.getBoundingClientRect(); const h = Math.max(r.height, t?.height ?? 0); const w = Math.max(r.width, t?.width ?? 0);
    if ((h < 24 || w < 24) && !/range|checkbox|radio|file|hidden/.test(el.type)) out.push(`SMALL ${name(el)} "${(label || '').slice(0, 30)}" ${Math.round(w)}x${Math.round(h)}`);
  }
  // White signs on the clear glass of a light theme: the room is dark, so its glass must be the dark one (`nx-night`).
  if (document.documentElement.dataset.theme === 'light') for (const el of document.querySelectorAll('[data-g="full"], [data-g="thin"]')) {
    const s = getComputedStyle(el); if (el.closest('.nx-night') || !seen(el) || s.getPropertyValue('--g-tint') || s.getPropertyValue('--g-tint-auto')) continue;
    if ((s.color.match(/[\d.]+/g) ?? []).slice(0, 3).every((v) => Number(v) > 215)) out.push(`PALE ${name(el)} "${(el.getAttribute('aria-label') || el.innerText || '').slice(0, 30)}" is white on clear glass`);
  }
  // The words of NEXUS on a choice or a button are never shortened with dots. What people call their things can be (`data-own`).
  for (const el of document.querySelectorAll('[role="tab"], [role="radio"], .nexus-tab-item, .nx-btn, .nx-win-do, .iw-presets button')) {
    if (el.matches('[data-own]') || !seen(el)) continue;
    for (const t of [el, ...el.querySelectorAll('*')]) { const c = getComputedStyle(t); if (c.textOverflow === 'ellipsis' && c.overflowX !== 'visible' && t.scrollWidth > t.clientWidth + 1 && t.innerText?.trim()) out.push(`DOTS "${t.innerText.trim().slice(0, 30)}" ${name(t)}`); }
  }
  // A click on the words of a label goes to the first thing in it: that must not be a button.
  for (const l of document.querySelectorAll('label')) if (l.control?.tagName === 'BUTTON' && l.querySelector('input:not([type=hidden]), select, textarea')) out.push(`LABEL "${l.innerText.trim().slice(0, 30)}" presses a button`);
  // Behind an open dialog nothing is there to be read.
  const front = [...document.querySelectorAll('[aria-modal="true"]')].filter(seen).pop();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let node = 0; const owner = new Map();
  /** A menu or a panel that lies on the page hides what is under it, if it is whole or blurs it. */
  const whole = (e) => { const s = getComputedStyle(e), m = s.backgroundColor.match(/[\d.]+/g) ?? []; return Number(m[3] ?? 1) > 0.985 || s.backdropFilter !== 'none'; };
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    node += 1;
    const s = n.textContent.trim(); const el = n.parentElement; if (!s || !el || /SCRIPT|STYLE|NOSCRIPT/.test(el.tagName) || (front && !front.contains(el)) || !seen(el) || el.closest('.sr-only') || !el.checkVisibility({ contentVisibilityAuto: true }) /* folded away */ || /^[\p{P}\p{S}\s]+$/u.test(s) /* a dot between two words */) continue;
    const g = document.createRange(); g.selectNodeContents(n); const r = g.getBoundingClientRect(); if (r.width < 2 || r.height < 2) continue;
    const c = getComputedStyle(el); const px = parseFloat(c.fontSize);
    if (px < 11 && !el.closest('[data-paper]')) out.push(`TINY ${px}px "${s.slice(0, 40)}" ${name(el)}`);
    owner.set(node, el);
    const box = scrolls(n.parentElement.firstElementChild ?? n.parentElement) ?? el;
    const inside = el.scrollWidth > el.clientWidth + 2 && /hidden|clip/.test(c.overflowX) && c.textOverflow !== 'ellipsis' && c.display !== 'inline';
    if (inside) out.push(`CUT "${s.slice(0, 40)}" ${name(el)}`);
    if (el.scrollHeight > el.clientHeight + 4 && /hidden|clip/.test(c.overflowY) && c.webkitLineClamp === 'none' && el.clientHeight > 0 && el.children.length === 0) out.push(`CUT-V "${s.slice(0, 40)}" ${name(el)}`);
    if (r.right > W + 1 && !box.closest?.('[class*="scroll"]') && !scrolls(el)) out.push(`EDGE "${s.slice(0, 40)}" ${name(el)} right ${Math.round(r.right)}`);
    // A word that goes on in the next line although it would stand on one ("example.co" / "m"). Codes and keys may be cut anywhere.
    if (g.getClientRects().length > 1 && !el.closest('pre, code, [data-paper]')) { let box = el; while (box.parentElement && getComputedStyle(box).display.startsWith('inline')) box = box.parentElement; const q = getComputedStyle(box), room = box.clientWidth - parseFloat(q.paddingLeft) - parseFloat(q.paddingRight); for (const x of [...n.textContent.matchAll(/[\p{L}\p{N}]{2,24}/gu)].filter((x) => !/^[0-9a-f]{12,}$/i.test(x[0])).slice(0, 60)) { const w = document.createRange(); w.setStart(n, x.index); w.setEnd(n, x.index + x[0].length); const rows = [...w.getClientRects()].filter((k) => k.width > 0.5); if (rows.length > 1 && new Set(rows.map((k) => Math.round(k.top / 4))).size > 1 && rows.reduce((a, k) => a + k.width, 0) < room - 1) { out.push(`BROKEN "${x[0]}" in "${s.slice(0, 40)}" ${name(el)}`); break; } } }
    const off = el.closest(OFF);
    let clip = { l: 0, t: 0, r: W, b: H };
    for (let p = el; p && p !== document.body; p = p.parentElement) { const q = getComputedStyle(p); if (/(auto|scroll|hidden|clip)/.test(q.overflow)) { const b = p.getBoundingClientRect(); clip = { l: Math.max(clip.l, b.left), t: Math.max(clip.t, b.top), r: Math.min(clip.r, b.right), b: Math.min(clip.b, b.bottom) }; } }
    // Words one by one where tabs and new lines are drawn: an empty tab is not a text.
    const cuts = /[\t\n]/.test(n.textContent) && c.whiteSpaceCollapse !== 'collapse' ? [...n.textContent.matchAll(/\S+/g)].slice(0, 80).map((x) => { const w = document.createRange(); w.setStart(n, x.index); w.setEnd(n, x.index + x[0].length); return w; }) : [g];
    for (const q of cuts.flatMap((x) => [...x.getClientRects()])) {
      const b = { x: q.x, y: q.y, w: q.width, h: q.height };
      if (q.width < 3 || q.left < clip.l - 1 || q.right > clip.r + 1 || q.top < clip.t - 1 || q.bottom > clip.b + 1) continue;
      // Words that do not answer the hand (a row that is off) are never found on top: for this one question they do, or they seem to be read through the bar they have rolled under.
      const deaf = c.pointerEvents === 'none', had = el.style.pointerEvents; if (deaf) el.style.pointerEvents = 'auto';
      const top = document.elementFromPoint(q.x + q.width / 2, q.y + q.height / 2); if (deaf) el.style.pointerEvents = had;
      // Rolled under the bar at the top, where the page fades out: not there to be read.
      if (main.scrollTop > 2 && main.contains(el) && q.top < 72) continue;
      const lid = (t) => { for (let k = t; k && !k.contains(el); k = k.parentElement) if (whole(k)) return true; return false; };
      const covered = top && !el.contains(top) && !top.contains(el) && (!deaf || lid(top));
      // Under a panel that is only half there, and does not blur: both are read, one through the other. (An invisible button over a card is no panel.)
      if (covered && !lid(top)) for (let k = top; k && !k.contains(el); k = k.parentElement) { const a = Number(getComputedStyle(k).backgroundColor.match(/[\d.]+/g)?.[3] ?? 1); if (a > 0.4 && a <= 0.985) { out.push(`THROUGH "${s.slice(0, 40)}" is read through ${name(k)}`); break; } }
      texts.push({ n: node, s: s.slice(0, 40), ...b, px, bold: +c.fontWeight >= 700, off: !!off, el: name(el), covered: covered ? name(top) : null });
    }
  }
  // The drawn signs of the buttons that say nothing else (a cross, a gear): it takes three to one to see them.
  const icons = [];
  for (const g of document.querySelectorAll('button svg, a[href] svg, [role="button"] svg, summary svg, label svg')) {
    const r = g.getBoundingClientRect(), el = g.closest('button, a[href], [role="button"], summary, label'); if (r.width < 9 || r.width > 40 || r.height < 9 || el.innerText?.trim() || (front && !front.contains(g)) || !seen(g) || r.left < 0 || r.right > W || r.top < 0 || r.bottom > H || !g.checkVisibility({ contentVisibilityAuto: true })) continue;
    const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!top || !el.contains(top) || (main.scrollTop > 2 && main.contains(el) && r.top < 72)) continue;
    icons.push({ s: `(${(el.getAttribute('aria-label') || el.title || el.innerText || '').trim().slice(0, 34)})`, x: r.x, y: r.y, w: r.width, h: r.height, px: 24, bold: false, off: !!el.closest(OFF), el: `${name(el)} svg` });
  }
  // What is chosen, and up to four that are not beside it: ui_contrast.py measures on the picture whether one sees which it is. A tick inside says it too.
  const picks = [], CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [aria-current]:not([aria-current="false"])';
  const open = (el) => { const r = el.getBoundingClientRect(); if (r.width < 20 || r.height < 20 || r.left < 3 || r.top < 3 || r.right > W - 3 || r.bottom > H - 3 || el.closest(OFF) || !seen(el) || !el.checkVisibility({ contentVisibilityAuto: true }) || (front && !front.contains(el))) return null; const all = [0.06, 0.5, 0.94].every((x) => [0.1, 0.5, 0.9].every((y) => { const t = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y); return t && el.contains(t); })); return all ? [r.x, r.y, r.width, r.height].map(Math.round) : null; };
  for (const el of document.querySelectorAll(CHOSEN)) {
    const on = el.matches('input, [role="switch"]') ? null : open(el); if (!on) continue;
    const say = ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current'].find((k) => el.hasAttribute(k)), row = el.closest('[role="radiogroup"], [role="tablist"], [role="group"], [role="listbox"], nav, ul') ?? el.parentElement, signs = el.querySelectorAll('svg').length;
    const rest = [...row.querySelectorAll(say === 'aria-current' ? el.tagName : `[${say}="false"]`)].filter((x) => x !== el && !x.matches(CHOSEN) && x.getAttribute('role') === el.getAttribute('role')); if (rest.some((x) => x.querySelectorAll('svg').length < signs)) continue;
    const off = rest.map(open).filter(Boolean).slice(0, 4); if (off.length) picks.push({ s: (el.innerText?.trim() || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').slice(0, 34), el: name(el), on, off });
  }
  // A sign alone in a box that one sees (a round button, the tile of a tool) stands in the middle of it.
  for (const g of document.querySelectorAll('svg')) {
    const el = g.parentElement, r = g.getBoundingClientRect(), b = el.getBoundingClientRect(); if (r.width < 9 || r.width > 60 || b.width > 110 || b.height > 110 || b.width < r.width + 5 || b.height < r.height + 5 || el.innerText?.trim() || getComputedStyle(g).position === 'absolute' || (front && !front.contains(g)) || !seen(g) || !g.checkVisibility({ contentVisibilityAuto: true })) continue;
    const c = getComputedStyle(el), drawn = c.backgroundImage !== 'none' || Number(c.backgroundColor.match(/[\d.]+/g)?.[3] ?? 1) > 0.02 || c.boxShadow !== 'none' || (parseFloat(c.borderTopWidth) > 0 && Number(c.borderTopColor.match(/[\d.]+/g)?.[3] ?? 1) > 0.02);
    if (!drawn || [...el.children].some((k) => k !== g && getComputedStyle(k).position !== 'absolute' && k.getBoundingClientRect().width > 1)) continue;
    const dx = r.x + r.width / 2 - b.x - b.width / 2, dy = r.y + r.height / 2 - b.y - b.height / 2;
    if (Math.abs(dx) > 1.6 || Math.abs(dy) > 1.6) out.push(`MIDDLE ${name(g)} in ${name(el)}: ${dx.toFixed(1)}, ${dy.toFixed(1)} away`);
  }
  // A pane of glass has some air around its words and its picture: made for a button without a body, it was as wide as they are, and they lay on its edge.
  for (const el of document.querySelectorAll('[data-g="full"], [data-g="thin"]:not(.nexus-tab-item), [data-g="none"]' /* under the hand it has one too */)) {
    const r = el.getBoundingClientRect(); if (r.width < 34 || !/\p{L}/u.test(el.innerText ?? '') || (front && !front.contains(el)) || !seen(el) || !el.checkVisibility({ contentVisibilityAuto: true })) continue;
    let left = 1e9, right = -1e9; const words = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = words.nextNode(); n; n = words.nextNode()) { if (!n.textContent.trim() || n.parentElement.closest('.sr-only') || n.parentElement.offsetWidth < 3 /* only for the ear */) continue; const q = document.createRange(); q.selectNodeContents(n); let end = 1e9; for (let k = n.parentElement; k && k !== el; k = k.parentElement) if (getComputedStyle(k).overflowX !== 'visible') end = Math.min(end, k.getBoundingClientRect().right) /* shortened with dots */; for (const k of q.getClientRects()) if (k.width > 1) { left = Math.min(left, k.left); right = Math.max(right, Math.min(end, k.right)); } }
    for (const k of [...el.querySelectorAll('svg, img')].map((x) => x.getBoundingClientRect())) if (k.width > 4 && k.width < r.width * 0.8) { left = Math.min(left, k.left); right = Math.max(right, k.right); }
    if (left - r.left < 4 || r.right - right < 4) out.push(`TIGHT "${el.innerText.trim().replace(/\s+/g, ' ').slice(0, 30)}" ${name(el)} in ${name(el.parentElement)} has ${Math.round(left - r.left)} and ${Math.round(r.right - right)} pixels at its sides`);
  }
  // A list or a window that rolls up and down is not to be pushed aside by a few pixels too: something in it is a little too wide.
  for (const el of document.querySelectorAll('main, main *, [role="dialog"] *, .nx-nav')) { if (!/auto|scroll/.test(getComputedStyle(el).overflowX)) continue; const more = el.scrollWidth - el.clientWidth; if (more > 0 && more < 24 && el.clientWidth > 60 && seen(el)) out.push(`ASKEW ${name(el)} can be pushed ${more}px aside`); }
  // The words of a button stand on one line. A card or a row that can be pressed has more than words, or a second line of its own.
  for (const el of document.querySelectorAll('button, a[href], [role="button"]')) {
    const words = []; const k = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = k.nextNode(); n; n = k.nextNode()) if (n.textContent.trim()) words.push(n);
    if (!words.length || !/\s/.test(el.innerText.trim()) /* one word, or an address */ || new Set(words.map((n) => n.parentElement)).size > 1 || !seen(el) || (front && !front.contains(el)) || !el.checkVisibility({ contentVisibilityAuto: true })) continue;
    const q = document.createRange(); q.setStartBefore(words[0]); q.setEndAfter(words[words.length - 1]); const rows = new Set([...q.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top / 5))); if (rows.size > 1 && el.innerText.trim().length < 34) out.push(`LINES "${el.innerText.trim().slice(0, 34)}" ${name(el)} has its words on ${rows.size} lines`);
  }
  // A page stands in the middle of its room, or fills it: with one side empty something has been pushed away.
  { const m = main.getBoundingClientRect(); let l = 1e9, r = 0; if (!front) for (const el of main.querySelectorAll('h1, h2, h3, p, button, input, textarea, img, canvas, li, small')) { const b = el.getBoundingClientRect(); if (b.width > 2 && b.height > 2 && b.bottom > 76 && b.top < H && b.right > m.left && b.left < m.right && seen(el)) { l = Math.min(l, b.left - m.left); r = Math.max(r, b.right - m.left); } } const free = m.width - r; if (r && l > m.width * 0.22 && l > free * 2 + 40) out.push(`ASIDE the page begins ${Math.round(l)}px from the left and ends ${Math.round(free)}px from the right`); }
  // What is made round is round, not an egg: the size of its box, not the turned or moved one.
  for (const el of document.querySelectorAll('body *')) {
    const c = getComputedStyle(el), w = el.offsetWidth, h = el.offsetHeight; if (c.borderTopLeftRadius !== '50%' || !w || Math.abs(w - h) < 2 || Math.min(w, h) < 5 || c.filter.includes('blur') || el.closest('[data-paper], [aria-hidden="true"] [data-paper]') || !seen(el)) continue;
    const drawn = Number(c.backgroundColor.match(/[\d.]+/g)?.[3] ?? 1) > 0.02 || parseFloat(c.borderTopWidth) > 0 || (c.backgroundImage !== 'none' && !c.backgroundImage.startsWith('radial'));
    if (drawn) out.push(`EGG ${name(el)} is ${w} by ${h}`);
  }
  const live = texts.filter((t) => !t.covered);
  for (let i = 0; i < live.length; i += 1) for (let j = i + 1; j < live.length; j += 1) {
    const a = live[i]; const b = live[j]; if (a.n === b.n) continue; /* a cut text has two boxes, with and without its end */ const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ox <= 3 || oy <= Math.min(a.h, b.h) * 0.35) continue;
    const lid = document.elementFromPoint(Math.max(a.x, b.x) + ox / 2, Math.max(a.y, b.y) + oy / 2)?.closest('[role="menu"], .nexus-floating-surface');
    if (lid && lid.contains(owner.get(a.n)) !== lid.contains(owner.get(b.n))) { if (!whole(lid)) out.push(`THROUGH "${(lid.contains(owner.get(a.n)) ? b : a).s}" is read through ${name(lid)}`); continue; }
    out.push(`OVER "${a.s}" / "${b.s}" ${a.el}`);
  }
  return { out: [...new Set(out)], texts: [...live, ...icons], picks };
};
