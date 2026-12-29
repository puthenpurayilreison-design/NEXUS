/**
 * What answers the hand, once for the whole window:
 *  - a pressed button is held in a lens, that bends its edge and leans to the finger (`.nx-press`);
 *  - every button is told what kind of glass it is (`data-g`, styles/buttons.css), and a button
 *    with a colour of its own is told that colour (`--g-tint-auto`), so the pane keeps it:
 *    also one that is made tomorrow. One that is chosen is a drop of glass as long as it is (`data-drop`);
 *  - a hero button (the download, a primary) bends what is behind it while it is on screen (`heroGlass`);
 *  - windows and theme changes start from the last press (`lastPress`).
 * The sidebar is never touched: no tag, no lens, no drop inside `.nx-side`.
 *
 * Cost, kept down on purpose: a class or aria change that changes nothing the
 * glass cares about is ignored without measuring anything; when buttons are
 * read again they are read together (every measurement first, every write
 * after), so the browser lays the page out once, not once per button; and at
 * most four hero lenses bend at once, lightly, because a backdrop lens is the
 * dearest thing on the page — fourteen of them made whole pages crawl.
 */
import { Motor, Spring } from '../island/spring';
import { bendNow, bendTired, canLiquid, capsule, liquid, watchBend } from './liquid';
import { NX_SPRING, isMotionDisabled } from './motion';

let press = { x: 0, y: 0, at: -1e9 };

/** The last press, if it happened just now. */
export function lastPress(): { x: number; y: number } | null {
  return performance.now() - press.at < 900 ? { x: press.x, y: press.y } : null;
}

/** Anchors that are buttons in everything but tag — the Open link beside a
 *  phone message, the drag-to-bookmarks pill — are glass like the rest.
 *  A plain link in a sentence is not a button and stays a link. */
const BUTTONS = 'button, [role="button"], a.nx-btn, a.rw-btn, a.dl-bookmark, summary';
/** These have a glass of their own. The sidebar first: its look, drop and
 *  movement are exactly as they were, and no lens ever bends its rows.
 *  And where what stands around a button is the pane already (a conversation,
 *  a list of channels, each with its small button beside the name): a pane in
 *  a pane is two edges where one should be. */
const OWN = '.ai-list li > button:first-child, .lv-lists > span > button, .nx-side, .nx-side *, .st-nav *, .liquid-segmented-strip [role="tab"], .liquid-segmented-strip .liquid-active-pill, .nx-light, .nx-island, .is-root *, .nx-player *, .la-full *';
/** A drawing: a swatch, a photo, a card, a switch. Its picture stays; only the bevel is added. */
const DRAWING = '.nx-card, .pw-type > div button, .home-tile, .home-app, .st-theme, .pc-part, .sc-tile, .lv-tile, .md-art, .nx-switch, [role="switch"], .hs-tints button, .hs-backs button, .iw-swatches button, .iw-backdrops button, .nc-looks > button, .pw-inks button, .qr-looks button, .st-scenes button, .dc-strip > button:not(.nx-icon-btn), .dc-new > button:not(.nx-icon-btn), .cl-map > button, .pc-map li > button, .hx-todo li > button:first-child, .st-dots button, .md-tile-art, .md-job-art';
/** A word or a row of a list: no body at rest, glass under the hand. */
const ROW = '.hx-tools button, .home-cards button, .nx-menu-row, .nx-spot-row, .nx-act-open, .md-choice, .md-item, .rw-row, .vt-link, .md-link, .md-have, .home-more, .cl-link, .cl-names button, .ai-list li > button, .tm-work nav > button';
/** Families that are a pane even when they happen to be transparent just now
 *  (a disabled Read, a quiet Read again). Their colour is in buttons.css. */
const PANE = '.nx-btn:not([data-variant="ghost"]), .md-get-main, .md-read, .md-engine-pill, .md-field-btn:not(.md-field-clear), .md-open, .rw-btn, .dl-bookmark, .hx-pill, .hx-round';
const THIN = '.nx-icon-btn, .nx-btn[data-variant="ghost"], .md-field-clear, .md-more';
/** Filled buttons that matter, even when nobody registered them: the main
 *  action of a widget bends like a primary does. Registration (`heroGlass`)
 *  still wins the few places, and can say no (a busy download, a quiet Read). */
const HERO_AUTO = ".md-get-main, .nx-btn[data-variant='primary'], .accent-glow-btn, .hx-pill[data-main], .hx-round[data-main]";
/** How much a filled button wants the lens: 1 a main action, 2 any other
 *  filled pane of a sensible size (one of those bends too, so a page with
 *  no primary on it — home, say — still has a hero; a primary that arrives
 *  takes its place), 0 never. Measured while deciding, with the rest. */
const heroTier = (el: HTMLElement, kind: Kind | null): number => {
  if (kind !== 'full' || el.matches(':disabled, [aria-disabled="true"]') || el.matches(OWN)) return 0;
  if (el.matches(HERO_AUTO)) return 1;
  const w = el.clientWidth, h = el.clientHeight;
  return !el.closest('.nx-bar') && w >= 24 && w <= 360 && h >= 24 && h <= 64 ? 2 : 0;
};
const CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [aria-current]:not([aria-current="false"])';

/* ---- every button is of glass ---- */
type Rgb = [number, number, number, number];
type Kind = 'full' | 'thin' | 'none' | 'rim';
/** A computed colour, however Chromium writes it: rgb(), color(srgb …) for a
 *  color-mix, oklch() for a Tailwind colour. */
const parse = (c: string): Rgb | null => {
  const m = /(rgba?|color|oklch|oklab)\(([^)]+)\)/.exec(c);
  if (!m) return null;
  const p = m[2].replace(/^srgb\s+/, '').split(/[\s,/]+/).filter(Boolean).map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : Number(v)));
  if (p.length < 3 || !p.every((v) => Number.isFinite(v))) return null;
  const a = p[3] ?? 1;
  if (m[1] === 'color') return [p[0] * 255, p[1] * 255, p[2] * 255, a];
  if (m[1] === 'oklch' || m[1] === 'oklab') {
    const [l, x, y] = m[1] === 'oklch' ? [p[0], p[1] * Math.cos((p[2] * Math.PI) / 180), p[1] * Math.sin((p[2] * Math.PI) / 180)] : p;
    const cube = (v: number) => v * v * v;
    const [r, g, b] = [
      cube(l + 0.3963377774 * x + 0.2158037573 * y),
      cube(l - 0.1055613458 * x - 0.0638541728 * y),
      cube(l - 0.0894841775 * x - 1.291485548 * y),
    ];
    const lin = [
      4.0767416621 * r - 3.3077115913 * g + 0.2309699292 * b,
      -1.2684380046 * r + 2.6097574011 * g - 0.3413193965 * b,
      -0.0041960863 * r - 0.7034186147 * g + 1.707614701 * b,
    ];
    const srgb = lin.map((v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * Math.max(0, v) ** (1 / 2.4) - 0.055));
    return [srgb[0], srgb[1], srgb[2], a];
  }
  return [p[0], p[1], p[2], a];
};
const coloursOf = (image: string): Rgb[] =>
  [...image.matchAll(/(?:rgba?|color|oklch|oklab)\([^)]+\)/g)].map((m) => parse(m[0])).filter((c): c is Rgb => !!c && c[3] > 0.05);
const chroma = ([r, g, b]: Rgb): number => Math.max(r, g, b) - Math.min(r, g, b);
const lightOf = ([r, g, b]: Rgb): number => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
const css = (c: Rgb): string => `rgb(${c.slice(0, 3).map((v) => Math.round(Math.min(255, Math.max(0, v)))).join(' ')})`;

/** The look of a button at rest. A colour that is changing just now shows, for a moment, something in between, and that must never become its glass:
 *  a row that was no longer chosen kept, as its own, the blue it was losing. So what counts is where each change will end. */
interface Worn { color: string; backgroundColor: string; backgroundImage: string; boxShadow: string; radius: string; named: string; fill: string }
const LANDS: Record<string, 'backgroundColor' | 'color' | 'boxShadow'> = { 'background-color': 'backgroundColor', color: 'color', 'box-shadow': 'boxShadow' };
function wornBy(el: HTMLElement): Worn {
  const s = getComputedStyle(el);
  const worn: Worn = { color: s.color, backgroundColor: s.backgroundColor, backgroundImage: s.backgroundImage, boxShadow: s.boxShadow, radius: s.borderTopLeftRadius, named: s.getPropertyValue('--g-tint').trim(), fill: s.getPropertyValue('--g-fill').trim() };
  // Asked of the button and not of the page, and after reading it: the rows the browser has put to sleep answer only like this.
  for (const a of typeof CSSTransition === 'undefined' ? [] : el.getAnimations()) {
    const name = a instanceof CSSTransition && LANDS[a.transitionProperty], end = name && a.effect instanceof KeyframeEffect && a.effect.getKeyframes().at(-1)?.[name];
    if (name && typeof end === 'string') worn[name] = end;
  }
  return worn;
}
/** Whether it wears a solid colour: a blue pill is a blue pill also when its family says "icon". */
const solidColour = (s: Worn): boolean =>
  [parse(s.backgroundColor), ...coloursOf(s.backgroundImage)].some((c) => !!c && c[3] >= 0.5 && chroma(c) > 28);

const AUTO_VARS = ['--g-tint-auto', '--g-tint-2-auto', '--g-fill-auto', '--g-floor-auto', '--g-floor-p-auto'];
function clearAuto(el: HTMLElement): void {
  for (const v of AUTO_VARS) el.style.removeProperty(v);
  if (el.getAttribute('style') === '') el.removeAttribute('style');
  el.removeAttribute('data-g-auto');
}

/** The colour a plain button already wears, handed to the recipe. A family
 *  button already said its colour in CSS (--g-tint) and is left alone; a
 *  neutral button keeps no colour here, so a theme change cannot strand it
 *  with yesterday's grey. Only a near-black or near-white body is its own.
 *  Returns the variables to write; nothing is written while reading. */
function tintVars(s: Worn): [string, string][] {
  if (s.named) return [];
  const ink = parse(s.color);
  const darkInk = ink ? lightOf(ink) < 0.45 : false;
  const set = (fill: number, colour?: Rgb, second?: Rgb, floor?: string, floorP?: number): [string, string][] => {
    const out: [string, string][] = [['--g-fill-auto', `${fill}%`]];
    if (colour) out.push(['--g-tint-auto', css(colour)]);
    if (second) out.push(['--g-tint-2-auto', css(second)]);
    if (floor) out.push(['--g-floor-auto', floor]);
    if (floorP) out.push(['--g-floor-p-auto', `${floorP}%`]);
    return out;
  };
  const gradient = coloursOf(s.backgroundImage);
  const solid = gradient.find((c) => chroma(c) > 28 && c[3] >= 0.5) ?? gradient[0];
  /** A wash of colour (danger, a tint, a chosen row) stays a wash, a little fuller so the bevel reads. */
  const wash = (c: Rgb, second?: Rgb) => set(Math.min(44, Math.max(22, Math.round(c[3] * 100) + 16)), c, second, undefined, 88);
  if (solid && s.backgroundImage !== 'none') {
    const second = gradient.find((c) => c !== solid && chroma(c) > 28);
    if (solid[3] < 0.5) return chroma(solid) > 28 ? wash(solid, second) : set(42, undefined, undefined, undefined, 72);
    if (chroma(solid) > 28) return set(84, solid, second, darkInk ? '#ffffff' : '#020617');
    if (Math.max(...solid.slice(0, 3)) < 32 || Math.min(...solid.slice(0, 3)) > 235) return set(84, solid, undefined, darkInk ? '#ffffff' : '#020617');
    return set(72);
  }
  const bg = parse(s.backgroundColor);
  if (!bg || bg[3] <= 0.03) return [];
  const extreme = Math.max(bg[0], bg[1], bg[2]) < 32 || Math.min(bg[0], bg[1], bg[2]) > 235;
  if (chroma(bg) > 28) {
    // A solid colour stays solid enough for its words.
    if (bg[3] < 0.5) return wash(bg);
    if (bg[3] < 0.85) return set(72, bg, undefined, darkInk ? '#ffffff' : '#020617');
    return set(84, bg, undefined, darkInk ? '#ffffff' : '#020617');
  }
  if (extreme && bg[3] >= 0.5) return set(84, bg, undefined, darkInk ? '#ffffff' : '#020617');
  if (bg[3] < 0.5) return set(42, undefined, undefined, undefined, 72);
  return set(72);
}

/** What is chosen has to look chosen. With a neutral fill it was a pane like the others, and among eleven of them the quietest: it takes
 *  the wash of the accent, as the chosen ones that say it by themselves (styles/buttons.css). */
const WASH: [string, string][] = [['--g-tint-auto', 'var(--nexus-accent)'], ['--g-fill-auto', '30%'], ['--g-floor-p-auto', '88%']];

/** A button with no size yet (a tab that is still folded away) is read again as soon as it has one. */
let sizes: ResizeObserver | null = null;
function whenSized(el: HTMLElement): void {
  sizes ??= typeof ResizeObserver === 'undefined' ? null : new ResizeObserver((all) => {
    const now = all.map((e) => e.target as HTMLElement).filter((x) => x.clientWidth > 0 || !x.isConnected);
    for (const x of now) sizes?.unobserve(x);
    if (now.some((x) => x.isConnected)) retagAll(now.filter((x) => x.isConnected));
  });
  sizes?.observe(el);
}

interface Decision { el: HTMLElement; kind: Kind | null; vars: [string, string][]; drop: boolean; /** white words on a colour of its own: less light from above, or they are not read */ bright: boolean; hero: number }
/** What kind of glass this button is, read with the recipe off it. Reading
 *  only: the caller writes every decision after measuring them all. */
function decide(el: HTMLElement): Decision {
  if (el.matches(OWN)) return { el, kind: null, vars: [], drop: false, bright: false, hero: 0 };
  let s: Worn | null = null;
  const style = () => (s ??= wornBy(el));
  const inlinePicture = /url\(/.test(el.style.backgroundImage) || (/url\(/.test(style().backgroundImage) && !el.matches(PANE));
  const inlineColour = !!el.style.backgroundColor || !!el.style.background;
  let kind: Kind;
  if (el.matches(DRAWING) || inlinePicture || (inlineColour && el.getAttribute('role') === 'radio')) kind = 'rim';
  else if (el.matches(ROW)) kind = 'none';
  else if (el.matches(THIN) && !(el.classList.contains('nx-icon-btn') && el.closest('li, [role="listitem"]')) && !solidColour(style())) kind = 'thin';
  else {
    const body = (parse(style().backgroundColor)?.[3] ?? 0) > 0.03 || style().backgroundImage !== 'none';
    if (body || el.matches(PANE)) {
      // A big coloured card that is a button is a card, not a pane.
      kind = !el.matches(PANE) && el.clientWidth > 360 && el.clientHeight > 96 ? 'rim' : 'full';
    } else {
      // Transparent and nobody named it: a pill with room in it is a thin
      // pane, a word or a wide row is glass only under the hand. A ghost
      // named by its family above is thin the same way, and the thin recipe
      // has a floor under it, so it is never fully clear.
      const w = el.clientWidth, h = el.clientHeight;
      if (!w && !h) whenSized(el);
      const radius = parseFloat(style().radius) || 0;
      kind = h >= 28 && h <= 64 && w > 0 && w <= 360 && radius >= 8 && !el.closest('li, [role="listitem"]') ? 'thin' : 'none';
    }
  }
  // What is chosen is a drop, unless it is a pane already (its fill says it)
  // or it wears a ring of its own that says "this one".
  const drop = (kind === 'none' || kind === 'rim') && el.matches(CHOSEN) && !el.matches('.nx-nav-row, [role="switch"], .st-theme')
    && !/inset|0px 0px 0px [1-9]/.test(style().boxShadow);
  const own = kind === 'full' ? tintVars(style()) : [], words = kind === 'full' ? parse(style().color) : null;
  const bright = !!words && lightOf(words) > 0.85 && (style().named ? parseFloat(style().fill) >= 70 : solidColour(style()));
  const tint = parse(own.find(([k]) => k === '--g-tint-auto')?.[1] ?? '');
  // Not a sheet of paper (dark words on white in a dark theme): on the accent they would not be read.
  const plain = !!words && !style().named && el.matches(CHOSEN) && (!tint || chroma(tint) <= 40) && lightOf(words) < 0.5 === (document.documentElement.dataset.theme === 'light');
  return { el, kind, vars: plain ? WASH : own, drop, bright, hero: heroTier(el, kind) };
}

/** Everything about a button the glass cares about, in one string. A mutation
 *  that leaves this unchanged (a slider's bars, a tab's aria, a class set to
 *  what it already was) costs no measurement at all. */
const signatures = new WeakMap<HTMLElement, string>();
const signature = (el: HTMLElement): string => [
  el.className, el.dataset.variant ?? '', el.getAttribute('role') ?? '',
  el.getAttribute('aria-checked') ?? '', el.getAttribute('aria-selected') ?? '',
  el.getAttribute('aria-pressed') ?? '', el.getAttribute('aria-current') ?? '',
  el.getAttribute('aria-disabled') ?? '', el.hasAttribute('disabled') ? 'd' : '',
  el.hasAttribute('data-main') ? 'm' : '', el.hasAttribute('data-quiet') ? 'q' : '', el.style.background, el.style.backgroundColor, el.style.backgroundImage,
].join('|');

/** Measure a set of buttons together, then write them together. */
function applyAll(els: HTMLElement[]): void {
  const fresh = [...new Set(els)].filter((el) => el.isConnected);
  if (!fresh.length) return;
  const decisions = fresh.map(decide);
  let heroesChanged = false;
  for (const { el, kind, vars, drop, bright, hero } of decisions) {
    el.toggleAttribute('data-g-bright', bright);
    if (!kind) {
      // In case it was tagged before it moved into the sidebar.
      el.removeAttribute('data-g');
      el.removeAttribute('data-drop');
      clearAuto(el);
    } else {
      el.dataset.g = kind;
      clearAuto(el);
      for (const [k, v] of vars) el.style.setProperty(k, v);
      if (vars.length) el.setAttribute('data-g-auto', '');
      if (drop) el.setAttribute('data-drop', '');
      else el.removeAttribute('data-drop');
    }
    signatures.set(el, signature(el));
    heroesChanged = heroAuto(el, hero) || heroesChanged;
  }
  if (heroesChanged) heroPump();
}

/** Read buttons again: their class changed, or the theme did. The recipe is
 *  taken off all of them first, so what is read is the colour underneath it,
 *  and the page is laid out once for the whole set. */
function retagAll(els: HTMLElement[]): void {
  const list = [...new Set(els)].filter((el) => el.matches(BUTTONS));
  for (const el of list) {
    el.removeAttribute('data-g');
    el.removeAttribute('data-drop');
    clearAuto(el);
  }
  applyAll(list);
}

/* ---- the hero lens: real bend, a few at a time --------------------------- */
/** Filled buttons that matter bend what is behind them at their edge. Only
 *  while on screen, only four at once and lightly (one displacement, no
 *  colour split), never in Gold, never with the bend off or transparency
 *  reduced, never under an opaque modal or while a film plays; the rest
 *  wear the same pane drawn with gradients. */
const HERO_MAX = 4;
interface Hero { explicit: boolean; veto: boolean; auto: boolean; tier: number; seen: boolean; ratio: number }
const heroes = new Map<HTMLElement, Hero>();
const heroLive = new Map<HTMLElement, () => void>();
let heroWatch: IntersectionObserver | null = null;
let heroScanAt = 0;
let heroRetry: ReturnType<typeof setTimeout> | null = null;
const lessTransparency = typeof matchMedia !== 'undefined' ? matchMedia('(prefers-reduced-transparency: reduce)') : null;

function heroOff(el: HTMLElement): void {
  heroLive.get(el)?.();
  heroLive.delete(el);
  el.removeAttribute('data-g-hero');
}
function heroForget(el: HTMLElement): void {
  heroOff(el);
  heroWatch?.unobserve(el);
  heroes.delete(el);
}
function heroEntry(el: HTMLElement): Hero {
  let h = heroes.get(el);
  if (!h) {
    h = { explicit: false, veto: false, auto: false, tier: 0, seen: false, ratio: 0 };
    heroes.set(el, h);
    heroWatch ??= new IntersectionObserver(
      (all) => {
        for (const e of all) {
          const entry = heroes.get(e.target as HTMLElement);
          if (!entry) continue;
          entry.seen = e.isIntersecting;
          entry.ratio = e.intersectionRatio;
        }
        heroPump();
      },
      { threshold: [0, 0.25, 0.6, 1] },
    );
    heroWatch.observe(el);
  }
  return h;
}
/** A filled button nobody registered. Returns whether anything changed. */
function heroAuto(el: HTMLElement, tier: number): boolean {
  const h = heroes.get(el);
  if (tier) {
    if (h?.auto && h.tier === tier) return false;
    const entry = heroEntry(el);
    entry.auto = true;
    entry.tier = tier;
    return true;
  }
  if (!h?.auto) return false;
  h.auto = false;
  h.tier = 0;
  if (!h.explicit && !h.veto) heroForget(el);
  return true;
}
const modalNow = (): Element | null =>
  document.querySelector('.nexus-modal-backdrop:not([aria-hidden="true"]) [aria-modal="true"], [aria-modal="true"]:not([aria-hidden="true"])');
function heroPump(): void {
  // Buttons that left the page for good do not hold a place.
  for (const [el, h] of heroes) if (!el.isConnected && !h.explicit && !h.veto) heroForget(el);
  const root = document.documentElement;
  const allowed = canLiquid() && bendNow() !== 'off' && !bendTired() && root.dataset.nexusTheme !== 'gold'
    && !root.hasAttribute('data-film') && !lessTransparency?.matches;
  if (!allowed) {
    for (const el of [...heroLive.keys()]) heroOff(el);
    return;
  }
  const modal = heroes.size ? modalNow() : null;
  const eligible = [...heroes].filter(([el, h]) =>
    h.seen && (h.explicit || h.auto) && !h.veto && el.isConnected && (!modal || modal.contains(el)));
  const rank = ([el, h]: [HTMLElement, Hero]) => (h.explicit ? 0 : h.tier === 1 ? (el.matches('.md-get-main, .nx-btn, .accent-glow-btn') ? 1 : 2) : 3);
  eligible.sort((a, b) => rank(a) - rank(b) || b[1].ratio - a[1].ratio);
  // Four at most, and only one of them merely a filled pane.
  const wanted = new Set<HTMLElement>();
  let filled = 0;
  for (const [el, h] of eligible) {
    if (wanted.size >= HERO_MAX) break;
    if (!h.explicit && h.tier === 2 && (filled += 1) > 1) continue;
    wanted.add(el);
  }
  // Self-heal: a page whose hero was registered while it had no size, or
  // never registered at all, still bends. Scan once in a while, only when
  // nothing is bending, for the best filled pane actually on screen.
  if (!wanted.size && performance.now() - heroScanAt <= 500 && !heroRetry) {
    heroRetry = setTimeout(() => { heroRetry = null; heroPump(); }, 550);
  }
  if (!wanted.size && performance.now() - heroScanAt > 500) {
    heroScanAt = performance.now();
    let best: HTMLElement | null = null, bestTier = 3;
    for (const el of document.querySelectorAll<HTMLElement>('button[data-g="full"]')) {
      const h = heroes.get(el);
      if (h?.veto || el.matches(':disabled, [aria-disabled="true"]') || el.closest('.nx-side, .nx-bar')) continue;
      const tier = el.matches(HERO_AUTO) ? 1 : 2;
      if (tier > bestTier) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 24 || r.width > 720 || r.height < 24 || r.height > 64) continue;
      if (r.bottom < 0 || r.top > innerHeight || r.right < 0 || r.left > innerWidth) continue;
      if (modal && !modal.contains(el)) continue;
      best = el; bestTier = tier;
      if (tier === 1) break;
    }
    if (best) {
      const entry = heroEntry(best);
      entry.auto = true;
      entry.tier = bestTier;
      entry.seen = true;
      entry.ratio = 1;
      wanted.add(best);
    }
  }
  for (const el of [...heroLive.keys()]) if (!wanted.has(el)) heroOff(el);
  for (const el of wanted) {
    if (heroLive.has(el)) continue;
    el.setAttribute('data-g-hero', '');
    heroLive.set(el, liquid(el, { edge: 14, bend: 44, blur: 0.4, split: 0, always: true, now: true, rest: true }));
  }
}
/** For a ref or an effect: glass that bends while `el` is on the page.
 *  Saying no is remembered too, so a busy download or a quiet Read is not
 *  promoted behind its back; the cleanup forgets both. */
export function heroGlass(el: HTMLElement | null, on = true): (() => void) | undefined {
  if (!el || el.closest('.nx-side')) return undefined;
  const h = heroEntry(el);
  h.explicit = on;
  h.veto = !on;
  heroPump();
  return () => {
    const entry = heroes.get(el);
    if (!entry) return;
    entry.explicit = false;
    entry.veto = false;
    if (!entry.auto) heroForget(el);
    heroPump();
  };
}

export function startPointerLight(): () => void {
  applyAll([...document.querySelectorAll<HTMLElement>(BUTTONS)]);
  // Class and state changes are read again, together, before the next
  // picture — but only a button whose glass could actually change, and
  // never the sidebar, the strips, the island or the player.
  const again = new Set<HTMLElement>();
  let queued = 0;
  const queue = (el: HTMLElement) => {
    again.add(el);
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      const all = [...again];
      again.clear();
      retagAll(all);
    });
  };
  const seen = new MutationObserver((all) => {
    const born: HTMLElement[] = [];
    let heroesGone = false;
    for (const m of all) {
      if (m.type === 'attributes') {
        const el = m.target as HTMLElement;
        if (!el.matches(BUTTONS)) continue;
        if (el.matches(OWN)) {
          if (el.dataset.g) queue(el);
          continue;
        }
        if (signatures.get(el) === signature(el)) continue;
        queue(el);
        // A row that is chosen changes the ground under the buttons that stand in it.
        if (m.attributeName?.startsWith('aria-')) el.closest('li, [role="listitem"]')?.querySelectorAll<HTMLElement>('[data-g]').forEach(queue);
        continue;
      }
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n.matches(BUTTONS)) born.push(n as HTMLElement);
        if (n.firstElementChild) born.push(...n.querySelectorAll<HTMLElement>(BUTTONS));
      }
      for (const n of m.removedNodes) {
        if (n instanceof Element && (n.hasAttribute('data-g-hero') || n.querySelector('[data-g-hero]'))) heroesGone = true;
      }
    }
    if (born.length) {
      // New buttons are tagged; ones that were only moved keep their glass
      // and just have their hero place looked at again.
      const fresh = born.filter((el) => !el.dataset.g || el.matches(OWN));
      applyAll(fresh);
      // One that changed while it was away from the page is read again.
      const stale = born.filter((el) => el.dataset.g && !el.matches(OWN) && signatures.get(el) !== signature(el));
      if (stale.length) retagAll(stale);
      let changed = false;
      for (const el of born) if (el.dataset.g) changed = heroAuto(el, heroTier(el, el.dataset.g as Kind)) || changed;
      if (changed) heroPump();
    }
    if (heroesGone) heroPump();
  });
  seen.observe(document.body, {
    childList: true, subtree: true, attributes: true,
    attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current', 'aria-disabled', 'class', 'data-variant', 'data-main', 'data-quiet', 'disabled', 'role'],
  });
  // A theme change can strand a captured colour, and give a body to a button
  // that had none; a film or Gold takes the hero lenses away and gives them back. A style variable changing on
  // <html> (the wallpaper veil, an accent) does neither, and must not make
  // every captured button be measured again on every tick of a slider.
  const theme = new MutationObserver((all) => {
    if (all.some((m) => m.attributeName !== 'data-film' && m.oldValue !== (m.target as Element).getAttribute(m.attributeName!))) {
      document.querySelectorAll<HTMLElement>('[data-g]').forEach(queue);
    }
    heroPump();
  });
  theme.observe(document.documentElement, {
    attributes: true, attributeOldValue: true,
    attributeFilter: ['data-theme', 'data-nexus-theme', 'data-glass-theme', 'data-film'],
  });
  // An opaque modal opening or closing: the lenses under it rest.
  let modalWas: Element | null = modalNow();
  const modalWatch = new MutationObserver((all) => {
    const touches = all.some((m) => m.type === 'attributes'
      ? (m.target as Element).closest('.nexus-modal-backdrop, [aria-modal="true"]')
      : [...m.addedNodes, ...m.removedNodes].some((n) => n instanceof Element && (n.matches('[aria-modal="true"], .nexus-modal-backdrop') || n.querySelector('[aria-modal="true"]'))));
    if (!touches) return;
    const now = modalNow();
    if (now !== modalWas) {
      modalWas = now;
      heroPump();
    }
  });
  modalWatch.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-hidden'] });
  const stopBend = watchBend(heroPump);
  const onTransparency = () => heroPump();
  lessTransparency?.addEventListener?.('change', onTransparency);
  heroPump();

  const down = (e: PointerEvent) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; };
  window.addEventListener('pointerdown', down, true);
  const stopHand = hand();
  return () => {
    seen.disconnect();
    theme.disconnect();
    modalWatch.disconnect();
    stopBend();
    lessTransparency?.removeEventListener?.('change', onTransparency);
    if (queued) cancelAnimationFrame(queued);
    window.removeEventListener('pointerdown', down, true);
    stopHand();
    for (const el of [...heroes.keys()]) heroForget(el);
  };
}

function hand(): () => void {
  const lens = document.createElement('div');
  lens.className = 'nx-press';
  lens.setAttribute('aria-hidden', 'true');
  document.body.append(lens);
  // The lens only exists while a button is held, so it bends harder than
  // the resting hero lens: pressed glass gives, and the edge shows it.
  const glass = capsule(lens, { edge: 12, bend: 34 });

  // ---- the lens on a pressed button: the button's own glass bending, in
  // the button's exact shape. It is never bigger than the button and
  // carries no ring of its own — a lens standing proud of a wide button
  // read as a second outline nearly touching the card's edge.
  const s = new Spring(1, 0.3, 0.5), dx = new Spring(0, 0.3, 0.55), dy = new Spring(0, 0.3, 0.55);
  // qx/qy follow the button's squash, so lens and button keep one outline
  // while held and spring back together.
  const qx = new Spring(1, 0.3, 0.55), qy = new Spring(1, 0.3, 0.55);
  let held: { x: number; y: number; cx: number; cy: number; w: number; h: number; el: HTMLElement; squash: Animation | null } | null = null, fade = 0;
  const drawLens = () => {
    if (!held) return;
    const lean = 1 + Math.abs(dx.v) / 400;
    lens.style.transform = `translate3d(${(held.cx - held.w / 2 + dx.v).toFixed(2)}px, ${(held.cy - held.h / 2 + dy.v).toFixed(2)}px, 0) scale(${(s.v * qx.v * lean).toFixed(4)}, ${(s.v * qy.v).toFixed(4)})`;
  };
  const runLens = new Motor(() => [s, dx, dy, qx, qy], drawLens);
  const grab = (e: PointerEvent) => {
    if (e.button !== 0 || isMotionDisabled() || !(e.target instanceof Element)) return;
    const b = e.target.closest<HTMLElement>(BUTTONS);
    if (!b || b.matches(OWN) || b.matches(':disabled, [aria-disabled="true"]')) return;
    // In a list of pages the rows touch: a lens there bends the icon at its end, the row beside it and the empty space between two groups.
    if (b.closest('.nx-side, .nx-nav, .st-nav')) return;
    const box = b.getBoundingClientRect();
    // Wide buttons are held too — Download is 507 wide and was left out by
    // an old size cap, so it never squashed. Only a card-sized button is
    // not a thing the hand holds. The capsule lens is drawn in three
    // parts, so width costs it nothing.
    if (box.width > 920 || box.height > 72 || box.width < 18 || box.height < 16) return;
    const over = document.fullscreenElement ?? document.body;
    if (lens.parentElement !== over) over.append(lens);
    // Exact size and corners of the button, every size: the bend belongs
    // to this piece of glass, not to a halo around it.
    const W = Math.round(box.width), H = Math.round(box.height);
    held = { x: e.clientX, y: e.clientY, cx: box.left + box.width / 2, cy: box.top + box.height / 2, w: W, h: H, el: b, squash: null };
    lens.style.width = `${W}px`;
    lens.style.height = `${H}px`;
    lens.style.borderRadius = `${parseFloat(getComputedStyle(b).borderTopLeftRadius) || 0}px`;
    glass.size(W, H);
    qx.jump(1); qy.jump(1);
    // The button itself gives under the finger: a slight squash, wider as
    // it gets shorter, transform only. A button positioned or turned by
    // its transform, or mid-entrance, is left to that movement — only the
    // lens answers. A plain press scale of its own (:active) is taken
    // over from where it stands, so Download squashes like the rest.
    const worn = getComputedStyle(b).transform;
    // matrix(1, 0, 0, 1, 0, 0) is a press scale in its first frame.
    const plain = worn === 'none' || /^matrix\((?:0\.9\d+|1(?:\.0\d+)?), 0, 0, (?:0\.9\d+|1(?:\.0\d+)?), 0, 0\)$/.test(worn);
    // A running CSS transition is the button's own :active scale arriving;
    // the squash takes over from it. An entrance animation is left alone.
    if (plain && typeof b.animate === 'function' && !b.getAnimations().some((a) => a.playState === 'running' && !(a instanceof CSSTransition))) {
      const sy = 1 - Math.min(0.055, 3.4 / box.height), sx = 1 + (1 - sy) * 0.35;
      held.squash = b.animate(
        [{ transform: worn === 'none' ? 'scale(1, 1)' : worn }, { transform: `scale(${sx.toFixed(4)}, ${sy.toFixed(4)})` }],
        { duration: 150, easing: 'cubic-bezier(0.22, 1, 0.36, 1)', fill: 'forwards' },
      );
      qx.aim(sx); qy.aim(sy);
    }
    window.clearTimeout(fade);
    s.jump(0.97); s.aim(1); dx.jump(0); dy.jump(0);
    lens.setAttribute('data-on', '');
    drawLens();
    runLens.wake();
  };
  const pull = (e: PointerEvent) => {
    if (!held || !lens.hasAttribute('data-on')) return;
    if (e.buttons === 0) return release();
    // As something thick: the further, the harder.
    const soft = (d: number) => Math.sign(d) * 7 * (1 - 1 / (1 + Math.abs(d) / 60));
    dx.aim(soft(e.clientX - held.x)); dy.aim(soft(e.clientY - held.y));
    runLens.wake();
  };
  function release(): void {
    if (!held || !lens.hasAttribute('data-on')) return;
    s.aim(1); dx.aim(0); dy.aim(0); qx.aim(1); qy.aim(1);
    runLens.wake();
    // The squash springs back soft, from wherever it had got to — a quick
    // click released mid-squash does not jump. The spring overshoots a
    // hair past rest, as held glass does when let go.
    if (held.squash && held.el.isConnected) {
      const el = held.el, from = getComputedStyle(el).transform;
      held.squash.cancel();
      const back = el.animate(
        [{ transform: from === 'none' ? 'scale(1, 1)' : from }, { transform: 'scale(1, 1)' }],
        { duration: 460, easing: NX_SPRING },
      );
      back.onfinish = () => back.cancel();
    }
    held.squash = null;
    // A quick click is seen, too.
    fade = window.setTimeout(() => lens.removeAttribute('data-on'), Math.max(0, 130 - (performance.now() - press.at)));
  }

  // Only the window losing focus lets go: a field losing focus to the
  // pressed button blur-bubbles to the window too, and that released the
  // lens and the squash in the same frame the finger landed (Download
  // after typing a link never squashed).
  const blur = (e: Event): void => { if (e.target === window) release(); };
  const passive = { passive: true, capture: true };
  const all: [string, (e: never) => void][] = [['pointermove', pull], ['pointerdown', grab], ['pointerup', release], ['pointercancel', release], ['scroll', release], ['blur', blur]];
  for (const [k, f] of all) window.addEventListener(k, f as EventListener, passive);
  return () => {
    for (const [k, f] of all) window.removeEventListener(k, f as EventListener, true);
    window.clearTimeout(fade);
    runLens.stop();
    glass.stop();
    lens.remove();
  };
}
