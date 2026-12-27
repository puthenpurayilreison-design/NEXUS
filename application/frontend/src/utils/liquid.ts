/**
 * Liquid Glass: the edge of a small pane bends what passes behind it, as thick glass does.
 *
 * A picture of the bend is made for the exact size of the pane (red moves sideways, green up and
 * down) and an SVG filter uses it on the backdrop. Only Chromium can do that; elsewhere, and in
 * the themes without glass, the pane keeps the plain blur of its style: the CSS reads
 * `var(--liquid, blur(…))`. For panes that lie over something: bars, menus, controls on a film.
 */
const NS = 'http://www.w3.org/2000/svg';
let works: boolean | null = null;
const able = (): boolean =>
  (works ??= typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#a)') && /Chrome\//.test(navigator.userAgent));
/** Whether this browser can bend a backdrop at all; elsewhere the drawn pane is the whole look. */
export const canLiquid = (): boolean => able();

/** Only the glass theme reads the bend: in the others nothing is drawn, and nothing is measured. */
const glassy = (): boolean => document.documentElement.dataset.glassTheme === 'true';
const panes = new Set<() => void>();
let theme: MutationObserver | null = null;

/**
 * A computer that cannot bend the glass and stay smooth gives up only what
 * 1.0.0.80 added on top: the cards (as already in 1.0.0.79) and the new hero
 * lenses, whose drawn glass stays. It never rests a lens that was already
 * there — capsule() (segmented bars, sliders, the .nx-press lens), the bars
 * and every other liquid() pane keep bending, however slow the start: turning
 * those off broke the sliders' bends and the pressed lens. Only a pane made
 * with `rest: true` (cards, heroes) is given back its plain glass. The first
 * seconds after the first lens are watched (the app arriving is given its
 * grace); sustained frames slower than ~18 a second rest cards and heroes.
 * Choosing a bend in Settings afterwards is the user's word and wins.
 */
let tired = false;
let watched = false;
const resters = new Set<() => void>();
export const bendTired = (): boolean => tired;
function restGlass(): void {
  if (tired) return;
  tired = true;
  /* Said on <html> too, so a test (or Settings) can declare the rest instead of guessing it. */
  document.documentElement.dataset.bendRested = '1';
  resters.forEach((f) => f());
  told.forEach((f) => f());
  look();
}
function watchFrames(): void {
  /* Only "auto" may rest, as in 1.0.0.79: a Strong or Soft chosen by the user wins. */
  if (watched || tired || chosen !== 'auto' || typeof requestAnimationFrame === 'undefined') return;
  watched = true;
  let gaps: number[] = [];
  let last = 0;
  let start = performance.now();
  const born = start;
  /* A hidden or minimised window paints no frames: that silence is not slowness.
     Forget what was counted and watch again from when it is seen. */
  const seen = (): void => { gaps = []; last = 0; start = performance.now(); };
  const done = (): void => { watched = false; document.removeEventListener('visibilitychange', seen); };
  document.addEventListener('visibilitychange', seen);
  const step = (now: number): void => {
    /* The user may choose Strong/Soft/Off while this watch is running: their
       word wins at once, so the watch ends instead of resting against it. */
    if (tired || chosen !== 'auto') return done();
    /* Hidden, minimised or unfocused (1.0.0.79 checked hasFocus too): frames
       are throttled by the window, not by the glass. Count none of them. */
    if (document.hidden || !document.hasFocus()) {
      /* But not forever: half a minute unseen and the watch simply ends,
         undecided — no rest, no listener, no rAF left running. */
      if (now - born > 30_000) return done();
      seen(); requestAnimationFrame(step); return;
    }
    if (last) gaps.push(now - last);
    last = now;
    const elapsed = now - start;
    if (elapsed >= 1800) {
      const recent = gaps.slice(-12);
      const med = recent.length ? [...recent].sort((a, b) => a - b)[recent.length >> 1] : 0;
      if ((recent.length >= 12 && med > 55) || (elapsed > 3600 && gaps.length < 40)) { done(); return restGlass(); }
    }
    if (elapsed < 5200) requestAnimationFrame(step);
    else done();
  };
  requestAnimationFrame(step);
}

let home: SVGSVGElement | null = null;
let count = 0;

/** The same pane is drawn once: a menu that opens again, or a lens that slides over the same words, finds its picture. */
const drawn = new Map<string, string>();
function lensOf(w: number, h: number, r: number, edge: number): string {
  const key = `${w}x${h}x${Math.round(r)}x${edge}`;
  let url = drawn.get(key);
  if (!url) {
    url = lens(w, h, r, edge) as string;
    if (drawn.size > 80) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, url);
  }
  return url;
}

/**
 * The bend of a thick pane with a round edge: flat in the middle, and steeper and steeper toward the border, where it
 * shows what lies further inside. Only the border is worked out. Large panes at half the size: the bend is soft.
 */
function lens(width: number, height: number, radius: number, border: number, raw = false): string | HTMLCanvasElement {
  const area = width * height, by = area > 160_000 ? 0.34 : area > 36_000 ? 0.5 : 1, w = Math.max(2, Math.round(width * by)), h = Math.max(2, Math.round(height * by)), r = radius * by, edge = border * by;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h), hx = w / 2, hy = h / 2, all = new Uint32Array(img.data.buffer), rim = Math.ceil(Math.max(edge, r) + 1);
  all.fill(0xff808080);
  for (let y = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1) {
      if (x === rim && y >= rim && y < h - rim && w > rim * 2) x = w - rim;
      const px = x + 0.5 - hx, py = y + 0.5 - hy;
      const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
      const depth = r - len - Math.min(Math.max(qx, qy), 0); // how far inside the edge
      if (depth >= edge) continue;
      let nx = 0, ny = 0;
      if (len > 0) {
        nx = ox / len;
        ny = oy / len;
      } else if (qx > qy) nx = 1;
      else ny = 1;
      const k = 1 - Math.max(0, depth) / edge, bend = (0.35 * k * k + 0.65 * (1 - Math.sqrt(1 - k * k))) * 127, i = (y * w + x) * 4;
      img.data[i] = 128 - Math.sign(px) * nx * bend;
      img.data[i + 1] = 128 - Math.sign(py) * ny * bend;
    }
  g.putImageData(img, 0, 0);
  return raw ? c : c.toDataURL();
}

/* How much: chosen in Settings › Appearance. By itself it is strong, and the cards let go of it where it costs too much. */
export type Bend = 'auto' | 'strong' | 'soft' | 'off';
const KEY = 'nexus.glass.v1';
let chosen: Bend = 'auto';
try {
  const v = localStorage.getItem(KEY);
  if (v === 'strong' || v === 'soft' || v === 'off') chosen = v;
} catch {
  /* a private window: as it comes */
}
const told = new Set<() => void>();
/* Said on <html> too, so plain CSS can honour "off" without a lens to remove. */
const sayBend = (): void => { document.documentElement.dataset.bend = chosen; };
sayBend();
export const bendNow = (): Bend => chosen;
export const watchBend = (f: () => void): (() => void) => (told.add(f), () => void told.delete(f));
export function setBend(v: Bend): void {
  chosen = v;
  tired = false;
  delete document.documentElement.dataset.bendRested;
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* kept until the window closes */
  }
  sayBend();
  panes.forEach((ask) => ask());
  told.forEach((f) => f());
  look();
  /* Back to auto after Strong/Soft: watch again now, not at the next new pane. */
  watchFrames();
}

function defs(): SVGSVGElement {
  if (!home) {
    home = document.createElementNS(NS, 'svg');
    home.setAttribute('aria-hidden', 'true');
    home.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    document.body.append(home);
  }
  return home;
}

/* The browser reads the picture of a bend a moment after it is given: a filter that is kept has it already. So a page
   that is opened again bends from its first picture. */
const kept = new Map<string, { el: SVGFilterElement; users: number }>();
interface Bent { w: number; h: number; r: number; edge: number; bend: number; blur: number; split: number }
function filterFor(p: Bent): string {
  const key = [p.w, p.h, Math.round(p.r), p.edge, p.bend, p.blur, p.split].join('-');
  const known = kept.get(key);
  if (known) {
    // The last one used stays longest.
    kept.delete(key);
    kept.set(key, known);
    known.users += 1;
    return key;
  }
  const f = document.createElementNS(NS, 'filter');
  f.id = `nx-liquid-${(count += 1)}`;
  for (const [k, v] of Object.entries({ x: 0, y: 0, width: p.w, height: p.h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, String(v));
  const only = (c: number, from: string, to: string) => `<feColorMatrix in="${from}" values="${[0, 1, 2].map((i) => (i === c ? [0, 1, 2].map((j) => (j === c ? 1 : 0)).join(' ') + ' 0 0' : '0 0 0 0 0')).join(' ')} 0 0 0 1 0" result="${to}"/>`;
  const move = (by: number, to: string) => `<feDisplacementMap in="b" in2="m" scale="${by}" xChannelSelector="R" yChannelSelector="G" result="${to}"/>`;
  f.innerHTML =
    `<feGaussianBlur in="SourceGraphic" stdDeviation="${p.blur}" result="b"/>` +
    `<feImage href="${lensOf(p.w, p.h, p.r, p.edge)}" x="0" y="0" width="${p.w}" height="${p.h}" preserveAspectRatio="none" result="m"/>` +
    (p.split
      ? move(p.bend * (1 + p.split), 'r0') + only(0, 'r0', 'r') + move(p.bend, 'g0') + only(1, 'g0', 'g') + move(p.bend * (1 - p.split), 'b0') + only(2, 'b0', 'bl') +
        '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="bl" mode="screen" result="d"/>'
      : move(p.bend, 'd')) +
    `<feColorMatrix in="d" type="saturate" values="1.5"/>`;
  defs().append(f);
  kept.set(key, { el: f, users: 1 });
  if (kept.size > 140)
    for (const [k, v] of kept) {
      if (v.users > 0) continue;
      v.el.remove();
      kept.delete(k);
      if (kept.size <= 120) break;
    }
  return key;
}
const letGo = (key: string): void => {
  const k = kept.get(key);
  if (k) k.users -= 1;
};

/** Makes `el` liquid glass for as long as it lives. Gives back how to stop. `always`: also in the themes without glass (the bar over a film). `split`: how far the edge takes the colours apart, as a prism does; for small panes, it bends three times. `now`: measured at once, for what must be there with the first picture. `rest`: this pane may be given back its plain glass on a slow computer (cards, heroes); without it, never. */
export function liquid(el: HTMLElement | null, o: { edge?: number; bend?: number; blur?: number; always?: boolean; split?: number; large?: boolean; now?: boolean; rest?: boolean } = {}): () => void {
  if (!el || !able()) return () => undefined;
  let last = '', wait = 0, asked = 0, mine = '';
  const plain = () => {
    el.style.removeProperty('--liquid');
    if (mine) letGo(mine);
    mine = last = '';
  };
  const make = (): void => {
    if (!o.always && !glassy()) return;
    if (chosen === 'off' || (tired && o.rest)) return plain();
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    // Large panes would cost more than they show.
    window.clearTimeout(wait);
    if (w < 24 || h < 24 || w * h > (o.large ? 2_400_000 : 300_000)) return plain();
    const key = `${w}x${h}${chosen}`;
    if (key === last) return;
    // A large pane that is changing size is drawn again once, when it stands still.
    if (last && w * h > 40_000 && performance.now() - asked < 160) {
      asked = performance.now();
      wait = window.setTimeout(make, 180);
      return;
    }
    asked = performance.now();
    last = key;
    const was = mine;
    mine = filterFor({ w, h, r: Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2), edge: Math.min(o.edge ?? 14, h / 2), bend: (o.bend ?? 44) * (chosen === 'soft' ? 0.5 : 1), blur: o.blur ?? 5, split: o.split ?? 0 });
    if (was) letGo(was);
    el.style.setProperty('--liquid', `url(#${kept.get(mine)!.el.id})`);
  };
  if (o.now) make();
  // The first answer comes in the same picture, after the browser has laid the page out by itself.
  const ro = new ResizeObserver(make);
  ro.observe(el);
  // Asked again through the observer: measured here, the browser would have to lay out the page in the middle of the change.
  const again = () => {
    asked = 0;
    ro.unobserve(el);
    ro.observe(el);
  };
  panes.add(again);
  if (o.rest) resters.add(plain);
  watchFrames();
  if (!theme) {
    let was = glassy();
    theme = new MutationObserver(() => {
      if (glassy() === was) return;
      was = !was;
      if (was) panes.forEach((ask) => ask());
    });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-glass-theme'] });
  }
  return () => {
    panes.delete(again);
    resters.delete(plain);
    window.clearTimeout(wait);
    ro.disconnect();
    plain();
  };
}

/* ---------------------------------------------------------------- a drop that changes its width while it moves */

const parts = new Map<string, [string, string, string]>();
/** The two round ends and one column of the middle, which is only made wider: so no width needs a picture of its own. */
function drop3(h: number, edge: number, cap: number): [string, string, string] {
  const key = `${h}-${edge}`;
  const known = parts.get(key);
  if (known) return known;
  const w = cap * 2 + 1, whole = lens(w, h, h / 2, edge, true) as HTMLCanvasElement;
  const cut = (x: number, n: number) => {
    const c = document.createElement('canvas');
    c.width = n;
    c.height = h;
    c.getContext('2d')!.drawImage(whole, x, 0, n, h, 0, 0, n, h);
    return c.toDataURL();
  };
  const out: [string, string, string] = [cut(0, cap), cut(cap, 1), cut(cap + 1, cap)];
  parts.set(key, out);
  return out;
}

/** `size` is asked at every picture: nothing is loaded or drawn then, three numbers change. */
export function capsule(el: HTMLElement, o: { edge?: number; bend?: number } = {}): { size: (w: number, h: number) => void; stop: () => void } {
  if (!able()) return { size: () => undefined, stop: () => undefined };
  const f = document.createElementNS(NS, 'filter');
  f.id = `nx-liquid-${(count += 1)}`;
  for (const [k, v] of Object.entries({ x: 0, y: 0, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, String(v));
  let high = 0, wide = 0, how = '', cap = 0;
  const plain = (): void => { high = 0; wide = 0; how = ''; el.style.removeProperty('--liquid'); };
  watchFrames();
  const size = (w: number, h: number): void => {
    if (chosen === 'off') return plain();
    if (h < 14 || h > 120) return;
    if (h !== high || how !== chosen) {
      const edge = Math.min(Math.round(o.edge ?? 11), Math.floor(h / 2));
      cap = Math.ceil(Math.max(h / 2, edge)) + 1;
      const [l, m, r] = drop3(h, edge, cap);
      const img = (href: string, x: number, n: number, to: string) => `<feImage href="${href}" x="${x}" y="0" width="${n}" height="${h}" preserveAspectRatio="none" result="${to}"/>`;
      f.innerHTML =
        img(m, cap - 1, 10, 'c') + img(l, 0, cap, 'l') + img(r, 0, cap, 'r') +
        '<feFlood flood-color="rgb(128,128,128)" result="g"/><feMerge result="m"><feMergeNode in="g"/><feMergeNode in="c"/><feMergeNode in="l"/><feMergeNode in="r"/></feMerge>' +
        `<feDisplacementMap in="SourceGraphic" in2="m" scale="${(o.bend ?? 20) * (chosen === 'soft' ? 0.5 : 1)}" xChannelSelector="R" yChannelSelector="G"/>`;
      f.setAttribute('height', String(h));
      high = h;
      how = chosen;
      wide = 0;
      if (!f.isConnected) defs().append(f);
      el.style.setProperty('--liquid', `url(#${f.id})`);
    }
    const n = Math.max(cap * 2, Math.round(w));
    if (n === wide) return;
    wide = n;
    f.setAttribute('width', String(n));
    f.children[0].setAttribute('width', String(n - cap * 2 + 2));
    f.children[2].setAttribute('x', String(n - cap));
  };
  return { size, stop: () => { f.remove(); el.style.removeProperty('--liquid'); } };
}

/** For a `ref`: glass while the element is on the page. */
export const liquidRef = (o?: Parameters<typeof liquid>[1]) => (el: HTMLElement | null) => (el ? liquid(el, o) : undefined);

/* ---------------------------------------------------------------- the cards */

/** Every card that lies on the background, not the ones on another card: those have nothing behind them to bend. */
const CARDS = '.nx-card, .md-stage, .nexus-card-standard, .hw-tile:not([data-full], [data-skin="bare"], [data-skin="color"]) .hw-card';
const cards = new Map<HTMLElement, () => void>();
let main: HTMLElement | null = null;
const wanted = (): boolean => able() && glassy() && chosen !== 'off' && !tired && document.documentElement.hasAttribute('data-wall');

/**
 * What fades hides from the glass inside of it all that lies behind (the browser draws it apart): a list or a group that
 * comes in fading would show its cards without the background for that time. Such an entrance is ended; the card has its own.
 */
function uncover(el: HTMLElement): void {
  for (let q = el.parentElement; q && q !== main; q = q.parentElement)
    for (const a of q.getAnimations()) {
      const e = a.effect as KeyframeEffect | null;
      if (a instanceof CSSAnimation && e?.getTiming().iterations === 1 && e.getKeyframes().some((k) => 'opacity' in k)) a.cancel();
    }
}

/** The glass of every card on the page, now. */
export function look(): void {
  const on = wanted();
  for (const [el, stop] of cards)
    if (!on || !el.isConnected) {
      stop();
      el.removeAttribute('data-lens');
      cards.delete(el);
    }
  if (!on || !main) return;
  for (const el of main.querySelectorAll<HTMLElement>(CARDS)) {
    if (cards.has(el) || el.parentElement?.closest(CARDS)) continue;
    const small = el.offsetWidth * el.offsetHeight < 110_000;
    el.setAttribute('data-lens', '');
    uncover(el);
    cards.set(el, liquid(el, { edge: small ? 30 : 40, bend: small ? 96 : 130, blur: 1.4, split: small ? 0.05 : 0, large: true, now: true, rest: true }));
  }
}

/**
 * Glass cards over the background you chose: their edges and corners bend it. `page` is where the tools are shown.
 * Where a computer cannot keep up, the cards go back to plain glass until NEXUS is opened again (unless “Strong” was chosen).
 */
export function bendCards(page: HTMLElement | null): () => void {
  if (!page || !able()) return () => undefined;
  main = page;
  // Told before the next picture is drawn: what is new gets its glass in time for it. Only what holds elements counts, not every number that changes.
  // A page being built adds cards in many pieces; they are looked at once,
  // in the picture they first appear in, not once per piece.
  let queued = 0;
  const soon = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => { queued = 0; look(); });
  };
  const born = new MutationObserver((all) => {
    if (all.some((m) => [...m.addedNodes, ...m.removedNodes].some((n) => n.nodeType === 1 && ((n as Element).matches(CARDS) || (n as Element).querySelector(CARDS))))) soon();
  }), root = new MutationObserver(look);
  born.observe(page, { childList: true, subtree: true });
  root.observe(document.documentElement, { attributes: true, attributeFilter: ['data-wall', 'data-glass-theme'] });
  look();
  // Every few seconds, for half a second, the pictures are timed.
  let poor = 0;
  const timer = window.setInterval(() => {
    if (chosen !== 'auto' || !cards.size || document.hidden || !document.hasFocus()) return;
    const gaps: number[] = [];
    let was = 0;
    const step = (now: number) => {
      if (was) gaps.push(now - was);
      was = now;
      if (gaps.length < 24) return void requestAnimationFrame(step);
      const mid = gaps.sort((x, y) => x - y)[12];
      poor = mid > 24 ? poor + 1 : 0;
      if (poor < 3) return;
      restGlass();
    };
    requestAnimationFrame(step);
  }, 4000);
  return () => {
    window.clearInterval(timer);
    if (queued) cancelAnimationFrame(queued);
    born.disconnect();
    root.disconnect();
    main = null;
    look();
  };
}
/** The cards were given back their plain glass, to keep NEXUS smooth. */
export const cardsRest = (): boolean => tired;
