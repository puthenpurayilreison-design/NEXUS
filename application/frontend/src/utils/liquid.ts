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

/** Only the glass theme reads the bend: in the others nothing is drawn, and nothing is measured. */
const glassy = (): boolean => document.documentElement.dataset.glassTheme === 'true';
const panes = new Set<() => void>();
let theme: MutationObserver | null = null;

let home: SVGSVGElement | null = null;
let count = 0;

/** The same pane is drawn once: a menu that opens again, or a lens that slides over the same words, finds its picture. */
const drawn = new Map<string, string>();
function lensOf(w: number, h: number, r: number, edge: number): string {
  const key = `${w}x${h}x${Math.round(r)}x${edge}`;
  let url = drawn.get(key);
  if (!url) {
    url = lens(w, h, r, edge);
    if (drawn.size > 80) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, url);
  }
  return url;
}

/**
 * The bend of a thick pane with a round edge: flat in the middle, and steeper and steeper toward the border, where it
 * shows what lies further inside. Only the border is worked out. Large panes at half the size: the bend is soft.
 */
function lens(width: number, height: number, radius: number, border: number): string {
  const by = width * height > 90_000 ? 0.5 : 1, w = Math.max(2, Math.round(width * by)), h = Math.max(2, Math.round(height * by)), r = radius * by, edge = border * by;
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
  return c.toDataURL();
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
export const bendNow = (): Bend => chosen;
export const watchBend = (f: () => void): (() => void) => (told.add(f), () => void told.delete(f));
export function setBend(v: Bend): void {
  chosen = v;
  tired = false;
  try {
    localStorage.setItem(KEY, v);
  } catch {
    /* kept until the window closes */
  }
  panes.forEach((ask) => ask());
  told.forEach((f) => f());
  look();
}

/** Makes `el` liquid glass for as long as it lives. Gives back how to stop. `always`: also in the themes without glass (the bar over a film). `split`: how far the edge takes the colours apart, as a prism does; for small panes, it bends three times. */
export function liquid(el: HTMLElement | null, o: { edge?: number; bend?: number; blur?: number; always?: boolean; split?: number; large?: boolean } = {}): () => void {
  if (!el || !able()) return () => undefined;
  const id = `nx-liquid-${(count += 1)}`;
  if (!home) {
    home = document.createElementNS(NS, 'svg');
    home.setAttribute('aria-hidden', 'true');
    home.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    document.body.append(home);
  }
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  home.append(f);
  let last = '', wait = 0, asked = 0;
  const make = (): void => {
    if (!o.always && !glassy()) return;
    if (chosen === 'off') {
      el.style.removeProperty('--liquid');
      last = '';
      return;
    }
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    // Large panes would cost more than they show.
    window.clearTimeout(wait);
    if (w < 24 || h < 24 || w * h > (o.large ? 2_400_000 : 300_000)) {
      el.style.removeProperty('--liquid');
      last = '';
      return;
    }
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
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    const edge = Math.min(o.edge ?? 14, h / 2);
    for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, String(v));
    const k = (o.bend ?? 44) * (chosen === 'soft' ? 0.5 : 1), s = o.split ?? 0;
    const only = (c: number, from: string, to: string) => `<feColorMatrix in="${from}" values="${[0, 1, 2].map((i) => (i === c ? [0, 1, 2].map((j) => (j === c ? 1 : 0)).join(' ') + ' 0 0' : '0 0 0 0 0')).join(' ')} 0 0 0 1 0" result="${to}"/>`;
    const move = (by: number, to: string) => `<feDisplacementMap in="b" in2="m" scale="${by}" xChannelSelector="R" yChannelSelector="G" result="${to}"/>`;
    f.innerHTML =
      `<feGaussianBlur in="SourceGraphic" stdDeviation="${o.blur ?? 5}" result="b"/>` +
      `<feImage href="${lensOf(w, h, r, edge)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>` +
      (s
        ? move(k * (1 + s), 'r0') + only(0, 'r0', 'r') + move(k, 'g0') + only(1, 'g0', 'g') + move(k * (1 - s), 'b0') + only(2, 'b0', 'bl') +
          '<feBlend in="r" in2="g" mode="screen" result="rg"/><feBlend in="rg" in2="bl" mode="screen" result="d"/>'
        : move(k, 'd')) +
      `<feColorMatrix in="d" type="saturate" values="1.5"/>`;
    el.style.setProperty('--liquid', `url(#${id})`);
  };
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
    window.clearTimeout(wait);
    ro.disconnect();
    f.remove();
    el.style.removeProperty('--liquid');
  };
}

/** For a `ref`: glass while the element is on the page. */
export const liquidRef = (o?: Parameters<typeof liquid>[1]) => (el: HTMLElement | null) => (el ? liquid(el, o) : undefined);

/* ---------------------------------------------------------------- the cards */

/** Every card that lies on the background, not the ones on another card: those have nothing behind them to bend. */
const CARDS = '.nx-card, .md-stage, .nexus-card-standard, .hw-tile:not([data-full], [data-skin="bare"], [data-skin="color"]) .hw-card';
const cards = new Map<HTMLElement, () => void>();
let tired = false, soon = 0, main: HTMLElement | null = null;
const wanted = (): boolean => able() && glassy() && chosen !== 'off' && !tired && document.documentElement.hasAttribute('data-wall');

function look(): void {
  window.clearTimeout(soon);
  soon = 0;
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
    cards.set(el, liquid(el, { edge: small ? 30 : 40, bend: small ? 96 : 130, blur: 1.4, split: small ? 0.05 : 0, large: true }));
  }
}

/**
 * Glass cards over the background you chose: their edges and corners bend it. `page` is where the tools are shown.
 * Where a computer cannot keep up, the cards go back to plain glass until NEXUS is opened again (unless “Strong” was chosen).
 */
export function bendCards(page: HTMLElement | null): () => void {
  if (!page || !able()) return () => undefined;
  main = page;
  const later = () => { soon ||= window.setTimeout(look, 60); };
  const born = new MutationObserver(later), root = new MutationObserver(look);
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
      tired = true;
      look();
      told.forEach((f) => f());
    };
    requestAnimationFrame(step);
  }, 4000);
  return () => {
    window.clearInterval(timer);
    born.disconnect();
    root.disconnect();
    main = null;
    look();
  };
}
/** The cards were given back their plain glass, to keep NEXUS smooth. */
export const cardsRest = (): boolean => tired;
