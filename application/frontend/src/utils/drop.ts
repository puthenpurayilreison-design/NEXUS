/**
 * The drop of glass under the hand, on every slider of NEXUS: the ones of components/NexusSlider.tsx, every plain
 * `<input type="range">`, and whatever else says `role="slider"`. There is one drop for the whole window. It lies over
 * the page, so it bends all that is under it, and a slider that is made tomorrow has it too, without doing anything.
 */
import { liquid } from './liquid';
import { isMotionDisabled } from './motion';

const W = 46, H = 30, SLIDERS = 'input[type="range"], [role="slider"]';
/** Where the hand can also pull beside the handle itself. */
const FIELDS = '.iw-compare, .fw-compare:not([data-near="true"])';

let drop: HTMLElement | null = null;
let held: { el: HTMLElement; id: number; x: number; y: number } | null = null;
let raf = 0;

const between = (v: number, a: number, b: number): number => Math.min(Math.max(v, a), Math.max(a, b));

/** Where the drop is: under the finger. The handle itself comes a picture later, and in steps; the drop does neither, as long as they are together. */
function place(el: HTMLElement, x: number, y: number): [number, number] {
  const [mx, my] = middle(el, y), r = el.getBoundingClientRect();
  if (r.width < 60 || el.closest('.fw-compare-line') || el.closest('[aria-orientation="vertical"]')) return [mx, my];
  const step = el instanceof HTMLInputElement ? Number(el.step || 1) / (Number(el.max || 100) - Number(el.min || 0) || 1) : 0.05;
  const at = between(x, r.left + 9, r.right - 9);
  return [Math.abs(at - mx) <= Math.max(28, step * r.width) ? at : mx, my];
}

/** The middle of the handle, on the window. */
function middle(el: HTMLElement, y: number): [number, number] {
  const r = el.getBoundingClientRect(), cy = r.top + r.height / 2;
  const thumb = el.querySelector<HTMLElement>('.nxsl-thumb')?.getBoundingClientRect();
  if (thumb?.width) return [thumb.left + thumb.width / 2, cy];
  const lo = Number(el.getAttribute('aria-valuemin') ?? 0), hi = Number(el.getAttribute('aria-valuemax') ?? 100);
  const at = (min: number, max: number, now: number, pad: number): [number, number] => [r.left + pad + (max > min ? between((now - min) / (max - min), 0, 1) : 0) * (r.width - pad * 2), cy];
  if (el instanceof HTMLInputElement) {
    // One that is only a place to pull, on a line that moves with it: the drop stays on the line.
    if (el.closest('.fw-compare-line')) { const l = el.closest('.fw-compare-line')!.getBoundingClientRect(); return [l.left + l.width / 2, between(y, l.top + H / 2, l.bottom - H / 2)]; }
    return at(Number(el.min || 0), Number(el.max || 100), Number(el.value), 9);
  }
  if (el.classList.contains('nxsl')) return at(lo, hi, Number(el.getAttribute('aria-valuenow')), 9);
  // A handle that moves itself. A tall one is held where the hand is.
  return [r.left + r.width / 2, r.height > H * 2 ? between(y, r.top + H / 2, r.bottom - H / 2) : cy];
}

function follow(): void {
  raf = 0;
  if (!held || !drop) return;
  if (!held.el.isConnected) return leave();
  const [x, y] = place(held.el, held.x, held.y);
  drop.style.transform = `translate3d(${(x - W / 2).toFixed(2)}px, ${(y - H / 2).toFixed(2)}px, 0)`;
  raf = requestAnimationFrame(follow);
}

function leave(): void {
  held?.el.removeAttribute('data-held');
  held = null;
  if (raf) cancelAnimationFrame(raf);
  raf = 0;
  drop?.removeAttribute('data-on');
}

function take(e: PointerEvent): void {
  if (held || e.button !== 0 || !(e.target instanceof Element) || !drop || isMotionDisabled()) return;
  const el = e.target.closest<HTMLElement>(SLIDERS) ?? e.target.closest(FIELDS)?.querySelector<HTMLElement>(SLIDERS);
  if (!el || el.matches(':disabled, [aria-disabled="true"]')) return;
  // In a film over the whole screen only what is inside of it is seen.
  const over = document.fullscreenElement ?? document.body;
  if (drop.parentElement !== over) over.append(drop);
  held = { el, id: e.pointerId, x: e.clientX, y: e.clientY };
  el.setAttribute('data-held', '');
  // The handle goes to the hand in the next picture: the drop is shown when it is there.
  raf = requestAnimationFrame(() => {
    follow();
    if (held) drop?.setAttribute('data-on', '');
  });
}

/** Once, when NEXUS starts. */
export function startDrop(): () => void {
  drop = document.createElement('div');
  drop.className = 'nx-drop';
  drop.setAttribute('aria-hidden', 'true');
  document.body.append(drop);
  const stop = liquid(drop, { edge: 13, bend: 26, blur: 0, always: true });
  const move = (e: PointerEvent) => { if (held && e.pointerId === held.id) { held.x = e.clientX; held.y = e.clientY; if (e.buttons === 0) leave(); } };
  const up = (e: PointerEvent) => { if (held && e.pointerId === held.id) leave(); };
  const all: [string, (e: never) => void][] = [['pointerdown', take], ['pointermove', move], ['pointerup', up], ['pointercancel', up], ['blur', leave]];
  for (const [k, f] of all) window.addEventListener(k, f as EventListener, k === 'blur' ? undefined : { capture: true, passive: true });
  return () => {
    for (const [k, f] of all) window.removeEventListener(k, f as EventListener, k === 'blur' ? undefined : { capture: true });
    leave();
    stop();
    drop?.remove();
    drop = null;
  };
}
