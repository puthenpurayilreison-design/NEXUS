/**
 * What answers the hand, once for the whole window:
 *  - a pressed button is held in a lens, that bends its edge and leans to the finger (`.nx-press`);
 *  - every button is told what kind of glass it is (`data-g`, styles/buttons.css), and a button
 *    with a colour of its own is told that colour (`--g-tint-auto`), so the pane keeps it:
 *    also one that is made tomorrow. One that is chosen is a drop of glass as long as it is (`data-drop`);
 *  - a hero button (the download, a primary) bends what is behind it while it is on screen (`heroGlass`);
 *  - windows and theme changes start from the last press (`lastPress`).
 * The sidebar is never touched: no tag, no lens, no drop inside `.nx-side`.
 */
import { Motor, Spring } from '../island/spring';
import { capsule, liquid } from './liquid';
import { isMotionDisabled } from './motion';

let press = { x: 0, y: 0, at: -1e9 };

/** The last press, if it happened just now. */
export function lastPress(): { x: number; y: number } | null {
  return performance.now() - press.at < 900 ? { x: press.x, y: press.y } : null;
}

const BUTTONS = 'button, [role="button"], a.nx-btn, summary';
/** These have a glass of their own. The sidebar first: its look, drop and
 *  movement are exactly as they were, and no lens ever bends its rows. */
const OWN = '.nx-side, .nx-side *, .st-nav *, .liquid-segmented-strip [role="tab"], .liquid-segmented-strip .liquid-active-pill, .nx-light, .nx-island, .is-root *, .nx-player *, .la-full *';
/** A drawing: a swatch, a photo, a card, a switch. Its picture stays; only the bevel is added. */
const DRAWING = '.nx-card, .home-tile, .home-app, .st-theme, .pc-part, .sc-tile, .lv-tile, .md-art, .nx-switch, [role="switch"], .hs-tints button, .hs-backs button, .iw-swatches button, .iw-backdrops button, .nc-looks > button, .pw-inks button, .qr-looks button, .st-scenes button, .dc-strip > button:not(.nx-icon-btn), .dc-new > button:not(.nx-icon-btn), .cl-map > button, .pc-map li > button, .hx-todo li > button:first-child, .st-dots button, .md-tile-art, .md-job-art';
/** A word or a row of a list: no body at rest, glass under the hand. */
const ROW = '.nx-menu-row, .nx-spot-row, .nx-act-open, .md-choice, .md-item, .rw-row, .vt-link, .md-link, .md-have, .home-more, .cl-link, .cl-names button, .ai-list li > button';
/** Families that are a pane even when they happen to be transparent just now
 *  (a disabled Read, a quiet Read again). Their colour is in buttons.css. */
const PANE = '.nx-btn:not([data-variant="ghost"]), .md-get-main, .md-read, .md-engine-pill, .md-field-btn:not(.md-field-clear), .md-open, .rw-btn, .hx-pill, .hx-round';
const THIN = '.nx-icon-btn, .nx-btn[data-variant="ghost"], .md-field-clear, .md-more';

/* ---- every button is of glass ---- */
type Rgb = [number, number, number, number];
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
const css = ([r, g, b]: Rgb): string => `rgb(${Math.round(r)} ${Math.round(g)} ${Math.round(b)})`;

function clearAuto(el: HTMLElement): void {
  for (const v of ['--g-tint-auto', '--g-tint-2-auto', '--g-fill-auto', '--g-floor-auto', '--g-floor-p-auto']) el.style.removeProperty(v);
  el.removeAttribute('data-g-auto');
}

/** The colour a plain button already wears, handed to the recipe. A family
 *  button already said its colour in CSS (--g-tint) and is left alone; a
 *  neutral button keeps no colour here, so a theme change cannot strand it
 *  with yesterday's grey. Only a near-black or near-white body is its own. */
function tint(el: HTMLElement, s: CSSStyleDeclaration): void {
  if (s.getPropertyValue('--g-tint').trim()) return;
  const ink = parse(s.color);
  const darkInk = ink ? lightOf(ink) < 0.45 : false;
  const set = (fill: number, colour?: Rgb, second?: Rgb, floor?: string, floorP?: number) => {
    el.style.setProperty('--g-fill-auto', `${fill}%`);
    if (colour) el.style.setProperty('--g-tint-auto', css(colour));
    if (second) el.style.setProperty('--g-tint-2-auto', css(second));
    if (floor) el.style.setProperty('--g-floor-auto', floor);
    if (floorP) el.style.setProperty('--g-floor-p-auto', `${floorP}%`);
    el.setAttribute('data-g-auto', '');
  };
  const gradient = coloursOf(s.backgroundImage);
  const solid = gradient.find((c) => chroma(c) > 28 && c[3] >= 0.5) ?? gradient[0];
  if (solid && s.backgroundImage !== 'none') {
    if (chroma(solid) > 28) {
      const second = gradient.find((c) => c !== solid && chroma(c) > 28);
      set(84, solid, second, darkInk ? '#ffffff' : '#020617');
    } else if (Math.max(...solid.slice(0, 3)) < 32 || Math.min(...solid.slice(0, 3)) > 235) {
      set(84, solid, undefined, darkInk ? '#ffffff' : '#020617');
    } else set(72);
    return;
  }
  const bg = parse(s.backgroundColor);
  if (!bg || bg[3] <= 0.03) return;
  const extreme = Math.max(bg[0], bg[1], bg[2]) < 32 || Math.min(bg[0], bg[1], bg[2]) > 235;
  if (chroma(bg) > 28) {
    // A wash of colour (danger, a tint) stays a wash, a little fuller so the
    // bevel reads; a solid colour stays solid enough for its words.
    if (bg[3] < 0.5) set(Math.min(44, Math.max(22, Math.round(bg[3] * 100) + 16)), bg, undefined, undefined, 88);
    else if (bg[3] < 0.85) set(72, bg, undefined, darkInk ? '#ffffff' : '#020617');
    else set(84, bg, undefined, darkInk ? '#ffffff' : '#020617');
  } else if (extreme && bg[3] >= 0.5) set(84, bg, undefined, darkInk ? '#ffffff' : '#020617');
  else if (bg[3] < 0.5) set(42, undefined, undefined, undefined, 72);
  else set(72);
}

function tag(el: Element): void {
  if (!(el instanceof HTMLElement) || el.dataset.g) return;
  if (el.matches(OWN)) {
    // In case it was tagged before it moved into the sidebar.
    el.removeAttribute('data-g');
    el.removeAttribute('data-drop');
    clearAuto(el);
    return;
  }
  const s = getComputedStyle(el);
  const inlinePicture = /url\(/.test(el.style.backgroundImage) || (/url\(/.test(s.backgroundImage) && !el.matches(PANE));
  const inlineColour = !!el.style.backgroundColor || !!el.style.background;
  if (el.matches(DRAWING) || inlinePicture || (inlineColour && el.getAttribute('role') === 'radio')) {
    el.dataset.g = 'rim';
    return;
  }
  if (el.matches(ROW)) {
    el.dataset.g = 'none';
    return;
  }
  const body = (parse(s.backgroundColor)?.[3] ?? 0) > 0.03 || s.backgroundImage !== 'none';
  if (el.matches(THIN) && !(el.classList.contains('nx-icon-btn') && el.closest('li, [role="listitem"]'))) {
    el.dataset.g = 'thin';
    return;
  }
  if (body || el.matches(PANE)) {
    // A big coloured card that is a button is a card, not a pane.
    if (!el.matches(PANE) && el.clientWidth > 360 && el.clientHeight > 96) {
      el.dataset.g = 'rim';
      return;
    }
    el.dataset.g = 'full';
    tint(el, s);
    return;
  }
  // Transparent and nobody named it: a pill with room in it is a thin pane,
  // a word or a wide row is glass only under the hand.
  const w = el.clientWidth, h = el.clientHeight;
  const radius = parseFloat(s.borderTopLeftRadius) || 0;
  el.dataset.g = h >= 28 && h <= 64 && w > 0 && w <= 360 && radius >= 8 && !el.closest('li, [role="listitem"]') ? 'thin' : 'none';
}

/** Read a button again: its class changed, or the theme did. The recipe is
 *  taken off first, so what is read is the colour underneath it. */
function retag(el: Element): void {
  if (!(el instanceof HTMLElement) || !el.matches(BUTTONS)) return;
  el.removeAttribute('data-g');
  clearAuto(el);
  tag(el);
  drop(el);
}

/* ---- what is chosen ---- */
const CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [aria-current]:not([aria-current="false"])';
function drop(el: Element): void {
  if (!(el instanceof HTMLElement) || !el.matches(BUTTONS) || el.matches(OWN)) return;
  el.removeAttribute('data-drop');
  // A ring that says "this one" stays; only what has no edge of its own gets the one of a drop. The page in the sidebar has its piece behind it.
  if (el.matches(CHOSEN) && !el.matches('.nx-nav-row, [role="switch"], .st-theme') && !/inset|0px 0px 0px [1-9]/.test(getComputedStyle(el).boxShadow)) el.setAttribute('data-drop', '');
}

/* ---- the hero lens: real bend, a few at a time --------------------------- */
/** Filled buttons that matter bend what is behind them at their edge. Only
 *  while on screen, only so many at once; the rest wear the drawn pane. */
const HERO_MAX = 14;
const heroSeen = new Set<HTMLElement>();
const heroLive = new Map<HTMLElement, () => void>();
let heroWatch: IntersectionObserver | null = null;
function heroPump(): void {
  for (const el of heroSeen) {
    if (heroLive.size >= HERO_MAX) return;
    if (heroLive.has(el) || !el.isConnected) continue;
    if (document.documentElement.dataset.nexusTheme === 'gold') continue;
    el.setAttribute('data-g-hero', '');
    heroLive.set(el, liquid(el, { edge: 10, bend: 26, blur: 2, split: 0.04, always: true }));
  }
}
function heroOff(el: HTMLElement): void {
  heroLive.get(el)?.();
  heroLive.delete(el);
  el.removeAttribute('data-g-hero');
}
/** For a ref or an effect: glass that bends while `el` is on the page. */
export function heroGlass(el: HTMLElement | null, on = true): (() => void) | undefined {
  if (!el || !on || el.closest('.nx-side')) return undefined;
  heroWatch ??= new IntersectionObserver(
    (all) => {
      for (const e of all) {
        const b = e.target as HTMLElement;
        if (e.isIntersecting) heroSeen.add(b);
        else {
          heroSeen.delete(b);
          heroOff(b);
        }
      }
      heroPump();
    },
    { threshold: 0.1 },
  );
  heroWatch.observe(el);
  return () => {
    heroWatch?.unobserve(el);
    heroSeen.delete(el);
    heroOff(el);
    heroPump();
  };
}

export function startPointerLight(): () => void {
  document.querySelectorAll(BUTTONS).forEach(tag);
  document.querySelectorAll(CHOSEN).forEach(drop);
  // Class and theme changes are read again, together, before the next picture:
  // a button that becomes chosen, or a page that turns light, keeps its colour.
  const again = new Set<Element>();
  let queued = 0;
  const queue = (el: Element) => {
    again.add(el);
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      const all = [...again];
      again.clear();
      all.forEach(retag);
    });
  };
  const seen = new MutationObserver((all) => {
    for (const m of all) {
      if (m.type === 'attributes') {
        // Chosen is a colour too: read the button again under its new state.
        queue(m.target as Element);
        continue;
      }
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n.matches(BUTTONS)) {
          tag(n);
          if (n.matches(CHOSEN)) drop(n);
        }
        if (n.firstElementChild) {
          n.querySelectorAll(BUTTONS).forEach(tag);
          n.querySelectorAll(CHOSEN).forEach(drop);
        }
      }
    }
  });
  seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current', 'class', 'data-variant'] });
  const theme = new MutationObserver(() => {
    document.querySelectorAll('[data-g-auto]').forEach(queue);
    heroPump();
  });
  theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-nexus-theme', 'data-glass-theme', 'style'] });

  const down = (e: PointerEvent) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; };
  window.addEventListener('pointerdown', down, true);
  const stopHand = hand();
  return () => {
    seen.disconnect();
    theme.disconnect();
    if (queued) cancelAnimationFrame(queued);
    window.removeEventListener('pointerdown', down, true);
    stopHand();
  };
}

function hand(): () => void {
  const lens = document.createElement('div');
  lens.className = 'nx-press';
  lens.setAttribute('aria-hidden', 'true');
  document.body.append(lens);
  const glass = capsule(lens, { edge: 12, bend: 22 });

  // ---- the lens on a pressed button
  const s = new Spring(1, 0.3, 0.5), dx = new Spring(0, 0.3, 0.55), dy = new Spring(0, 0.3, 0.55);
  let held: { x: number; y: number; cx: number; cy: number; w: number; h: number } | null = null, fade = 0;
  const drawLens = () => {
    if (!held) return;
    const sx = 1 + Math.abs(dx.v) / 90, sy = 1 + Math.abs(dy.v) / 70;
    lens.style.transform = `translate3d(${(held.cx - held.w / 2 + dx.v).toFixed(2)}px, ${(held.cy - held.h / 2 + dy.v).toFixed(2)}px, 0) scale(${(s.v * sx / Math.sqrt(sy)).toFixed(4)}, ${(s.v * sy / Math.sqrt(sx)).toFixed(4)})`;
  };
  const runLens = new Motor(() => [s, dx, dy], drawLens);
  const grab = (e: PointerEvent) => {
    if (e.button !== 0 || isMotionDisabled() || !(e.target instanceof Element)) return;
    const b = e.target.closest<HTMLElement>(BUTTONS);
    if (!b || b.matches(OWN) || b.matches(':disabled, [aria-disabled="true"]')) return;
    // In a list of pages the rows touch: a lens there bends the icon at its end, the row beside it and the empty space between two groups.
    if (b.closest('.nx-side, .nx-nav, .st-nav')) return;
    const box = b.getBoundingClientRect();
    if (box.width > 340 || box.height > 60 || box.width < 18 || box.height < 16) return;
    const over = document.fullscreenElement ?? document.body;
    if (lens.parentElement !== over) over.append(lens);
    const W = Math.round(Math.max(box.width, box.height) + 10), H = Math.round(box.height + 8);
    held = { x: e.clientX, y: e.clientY, cx: box.left + box.width / 2, cy: box.top + box.height / 2, w: W, h: H };
    lens.style.width = `${W}px`;
    lens.style.height = `${H}px`;
    glass.size(W, H);
    window.clearTimeout(fade);
    s.jump(0.9); s.aim(1.05); dx.jump(0); dy.jump(0);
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
    s.aim(1); dx.aim(0); dy.aim(0);
    runLens.wake();
    // A quick click is seen, too.
    fade = window.setTimeout(() => lens.removeAttribute('data-on'), Math.max(0, 130 - (performance.now() - press.at)));
  }

  const passive = { passive: true, capture: true };
  const all: [string, (e: never) => void][] = [['pointermove', pull], ['pointerdown', grab], ['pointerup', release], ['pointercancel', release], ['scroll', release], ['blur', release]];
  for (const [k, f] of all) window.addEventListener(k, f as EventListener, passive);
  return () => {
    for (const [k, f] of all) window.removeEventListener(k, f as EventListener, true);
    window.clearTimeout(fade);
    runLens.stop();
    glass.stop();
    lens.remove();
  };
}
