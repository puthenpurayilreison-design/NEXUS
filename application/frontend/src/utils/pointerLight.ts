/**
 * What answers the hand, once for the whole window:
 *  - a pressed button is held in a lens, that bends its edge and leans to the finger (`.nx-press`);
 *  - every button is told whether it has a body of its own (`data-g`), so that styles/buttons.css makes it of glass:
 *    also one that is made tomorrow. One that is chosen is a drop of glass as long as it is (`data-drop`);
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

/* ---- what is chosen ---- */
const CHOSEN = '[aria-checked="true"], [aria-selected="true"], [aria-pressed="true"], [aria-current]:not([aria-current="false"])';
function drop(el: Element): void {
  if (!(el instanceof HTMLElement) || !el.matches(BUTTONS) || el.matches(OWN)) return;
  el.removeAttribute('data-drop');
  // A ring that says "this one" stays; only what has no edge of its own gets the one of a drop. The page in the sidebar has its piece behind it.
  if (el.matches(CHOSEN) && !el.matches('.nx-nav-row, [role="switch"], .st-theme') && !/inset|0px 0px 0px [1-9]/.test(getComputedStyle(el).boxShadow)) el.setAttribute('data-drop', '');
}

export function startPointerLight(): () => void {
  document.querySelectorAll(BUTTONS).forEach(tag);
  document.querySelectorAll(CHOSEN).forEach(drop);
  const seen = new MutationObserver((all) => {
    for (const m of all) {
      if (m.type === 'attributes') {
        drop(m.target as Element);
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
  seen.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['aria-checked', 'aria-selected', 'aria-pressed', 'aria-current'] });

  const down = (e: PointerEvent) => { press = { x: e.clientX, y: e.clientY, at: performance.now() }; };
  window.addEventListener('pointerdown', down, true);
  const stopHand = hand();
  return () => {
    seen.disconnect();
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
    if (b.closest('.nx-nav, .st-nav')) return;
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
