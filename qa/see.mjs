// What is wrong with what is on the screen now, seen from inside the page: things outside the edge, cut texts, texts one over the other, buttons
// without a name, buttons and letters too small; and where every text and every sign of a button is, for ui_contrast.py to measure on the picture.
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
  const live = texts.filter((t) => !t.covered);
  for (let i = 0; i < live.length; i += 1) for (let j = i + 1; j < live.length; j += 1) {
    const a = live[i]; const b = live[j]; if (a.n === b.n) continue; /* a cut text has two boxes, with and without its end */ const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x); const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
    if (ox <= 3 || oy <= Math.min(a.h, b.h) * 0.35) continue;
    const lid = document.elementFromPoint(Math.max(a.x, b.x) + ox / 2, Math.max(a.y, b.y) + oy / 2)?.closest('[role="menu"], .nexus-floating-surface');
    if (lid && lid.contains(owner.get(a.n)) !== lid.contains(owner.get(b.n))) { if (!whole(lid)) out.push(`THROUGH "${(lid.contains(owner.get(a.n)) ? b : a).s}" is read through ${name(lid)}`); continue; }
    out.push(`OVER "${a.s}" / "${b.s}" ${a.el}`);
  }
  return { out: [...new Set(out)], texts: [...live, ...icons] };
};
