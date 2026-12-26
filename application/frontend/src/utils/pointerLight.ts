/**
 * What answers the hand, once for the whole window:
 *  - a small light that follows the pointer. Over a button it flows into the shape of the button and becomes its glass
 *    (`.nx-glow`); beside it, it is a drop of light again;
 *  - a pressed button is held in a lens, that bends its edge and leans to the finger (`.nx-press`);
 *  - every button is told whether it has a body of its own (`data-g`), so that styles/buttons.css makes it of glass:
 *    also one that is made tomorrow;
 *  - the edge of the card under the pointer catches the light (`--lit-x`, `--lit-y`, see glass.css);
 *  - windows and theme changes start from the last press (`lastPress`).
 */
import { Motor, Spring } from '../island/spring';
import { capsule } from './liquid';
import { isMotionDisabled } from './motion';

let press = { x: 0, y: 0, at: -1e9 };

/** The last press, if it happened just now. */
export function lastPress(): { x: number; y: number } | null {
  return performance.now() - press.at < 900 ? { x: press.x, y: press.y } : null;
}

const SURFACES = '.nx-card, .hw-card, .nexus-card-standard, .nexus-floating-surface, .md-stage';
/** How far from the pointer an edge still catches its light. */
const REACH = 130;
/** The free light, across. */
const SIZE = 104;
const BUTTONS = 'button, [role="button"], a.nx-btn, summary';
/** These have a glass of their own, or are a drawing. */
const OWN = '.liquid-segmented-strip *, .nx-light, .nx-island, .is-root *, .nx-player *, .la-full *';

/* ---- every button is of glass ---- */
const clear = (c: string): boolean => c === 'transparent' || /[,/]\s*0\)$/.test(c);
function tag(el: Element): void {
  if (!(el instanceof HTMLElement) || el.dataset.g || el.matches(OWN)) return;
  const s = getComputedStyle(el);
  const body = !clear(s.backgroundColor) || s.backgroundImage !== 'none';
  // `full` has a body. An icon alone gets a thin one. `none` is a word or a row: it becomes glass under the hand.
  el.dataset.g = body ? 'full' : el.classList.contains('nx-icon-btn') && !el.closest('.nx-bar, .nx-side, li, [role="listitem"]') ? 'thin' : 'none';
}

export function startPointerLight(): () => void {
  document.querySelectorAll(BUTTONS).forEach(tag);
  let gone: (() => void) | null = null;
  const seen = new MutationObserver((all) => {
    for (const m of all)
      for (const n of m.addedNodes) {
        if (!(n instanceof Element)) continue;
        if (n.matches(BUTTONS)) tag(n);
        if (n.firstElementChild) n.querySelectorAll(BUTTONS).forEach(tag);
      }
    gone?.();
  });
  seen.observe(document.body, { childList: true, subtree: true });

  const down = (e: PointerEvent) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; };
  window.addEventListener('pointerdown', down, true);
  const stopHand = window.matchMedia('(hover: hover)').matches ? hand((f) => { gone = f; }) : () => undefined;
  return () => {
    seen.disconnect();
    window.removeEventListener('pointerdown', down, true);
    stopHand();
  };
}

function hand(onChange: (f: () => void) => void): () => void {
  const make = (name: string) => {
    const el = document.createElement('div');
    el.className = name;
    el.setAttribute('aria-hidden', 'true');
    document.body.append(el);
    return el;
  };
  const glow = make('nx-glow'), lens = make('nx-press');
  const glass = capsule(lens, { edge: 12, bend: 22 });

  // ---- the light
  const x = new Spring(0, 0.2, 0.86), y = new Spring(0, 0.2, 0.86), w = new Spring(SIZE, 0.26, 0.78), h = new Spring(SIZE, 0.26, 0.78), r = new Spring(SIZE / 2, 0.26, 0.95);
  let on: HTMLElement | null = null, round = 0, wide = 0, px = 0, py = 0, here = false;
  const draw = () => {
    const W = Math.max(8, w.v), H = Math.max(8, h.v), fast = on ? 0 : Math.min(0.34, Math.hypot(x.speed, y.speed) / 5200);
    glow.style.width = `${W.toFixed(1)}px`;
    glow.style.height = `${H.toFixed(1)}px`;
    glow.style.borderRadius = `${Math.max(0, Math.min(r.v, W / 2, H / 2)).toFixed(1)}px`;
    // On its way it is drawn out, like a drop.
    glow.style.transform = `translate3d(${(x.v - W / 2).toFixed(2)}px, ${(y.v - H / 2).toFixed(2)}px, 0)${fast > 0.02 ? ` rotate(${Math.atan2(y.speed, x.speed).toFixed(3)}rad) scale(${(1 + fast).toFixed(3)}, ${(1 - fast * 0.5).toFixed(3)})` : ''}`;
    // In a button the light stays under the finger, and the button around it.
    glow.style.setProperty('--gx', `${(on ? px - x.v + W / 2 : W / 2).toFixed(1)}px`);
    glow.style.setProperty('--gy', `${(on ? py - y.v + H / 2 : H / 2).toFixed(1)}px`);
  };
  const run = new Motor(() => [x, y, w, h, r], draw);
  const free = () => {
    on = null;
    glow.removeAttribute('data-in');
    w.aim(SIZE);
    h.aim(SIZE);
    r.aim(SIZE / 2);
    x.aim(px);
    y.aim(py);
  };
  const settle = (target: Element | null) => {
    const b = target?.closest<HTMLElement>(BUTTONS) ?? null;
    const box = b && !b.matches(':disabled, [aria-disabled="true"]') && !b.matches(OWN) ? b.getBoundingClientRect() : null;
    if (!b || !box || box.width > 380 || box.height > 84 || box.width < 14) return free();
    if (on !== b) {
      round = parseFloat(getComputedStyle(b).borderTopLeftRadius) || 0;
      // A word has no body: the glass stands a little around it.
      wide = b.dataset.g === 'none' && round < 9 ? 1 : 0;
      on = b;
      glow.setAttribute('data-in', '');
    }
    x.aim(box.left + box.width / 2);
    y.aim(box.top + box.height / 2);
    w.aim(box.width + wide * 14);
    h.aim(box.height + wide * 6);
    r.aim(wide ? 12 : Math.min(round, box.height / 2));
  };

  // ---- the edge of the card
  const lit = new Set<HTMLElement>();
  const edges = (target: Element | null) => {
    const now: HTMLElement[] = [];
    // Never write a variable that is inherited on a card at every movement: the browser would work out all that is in it again.
    if (document.documentElement.dataset.glassTheme === 'true')
      for (let el = target?.closest<HTMLElement>(SURFACES) ?? null; el; el = el.parentElement?.closest<HTMLElement>(SURFACES) ?? null) {
        const box = el.getBoundingClientRect(), left = px - box.left, top = py - box.top;
        if (Math.min(left, top, box.right - px, box.bottom - py) > REACH) continue;
        el.style.setProperty('--lit-x', `${Math.round(left)}px`);
        el.style.setProperty('--lit-y', `${Math.round(top)}px`);
        if (!el.dataset.lit) el.dataset.lit = 'true';
        now.push(el);
      }
    for (const old of lit) if (!now.includes(old)) delete old.dataset.lit;
    lit.clear();
    now.forEach((e) => lit.add(e));
  };

  let raf = 0, last: PointerEvent | null = null;
  const hide = () => { here = false; glow.removeAttribute('data-on'); };
  const paint = () => {
    raf = 0;
    if (!last) return;
    const target = last.target instanceof Element ? last.target : null;
    px = last.clientX;
    py = last.clientY;
    if (isMotionDisabled()) return hide();
    edges(target);
    // A picture that lives and a film have their own light.
    if (target?.closest('.la-pane, .la-full, .nx-player, video, canvas') || document.fullscreenElement) return hide();
    settle(target);
    if (!here) {
      here = true;
      x.jump(x.to); y.jump(y.to); w.jump(w.to); h.jump(h.to); r.jump(r.to);
      glow.setAttribute('data-on', '');
    }
    run.wake();
  };
  const move = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    last = e;
    if (!raf) raf = requestAnimationFrame(paint);
  };
  // What was under the hand went away or moved: the light is a drop again until the hand moves.
  const loose = () => { if (on) { free(); run.wake(); } };
  onChange(() => { if (on && !on.isConnected) loose(); });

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
  const all: [string, (e: never) => void][] = [['pointermove', move], ['pointermove', pull], ['pointerdown', grab], ['pointerup', release], ['pointercancel', release], ['scroll', loose], ['blur', release]];
  for (const [k, f] of all) window.addEventListener(k, f as EventListener, passive);
  document.documentElement.addEventListener('pointerleave', hide);
  return () => {
    for (const [k, f] of all) window.removeEventListener(k, f as EventListener, true);
    document.documentElement.removeEventListener('pointerleave', hide);
    cancelAnimationFrame(raf);
    window.clearTimeout(fade);
    run.stop();
    runLens.stop();
    glass.stop();
    glow.remove();
    lens.remove();
  };
}
