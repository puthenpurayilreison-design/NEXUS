import { flushSync } from 'react-dom';
import { isMotionDisabled } from './motion';
import { lastPress } from './pointerLight';

type Doc = Document & { startViewTransition?: (cb: () => void) => { ready: Promise<void>; finished: Promise<void> } };

let running = 0;

/**
 * Changes the look of the whole window: the new one opens as a circle from the
 * place that was clicked. Without the browser feature, or with motion off, the
 * change is immediate.
 */
export function revealLook(change: () => void): void {
  const doc = document as Doc;
  if (isMotionDisabled() || !doc.startViewTransition || document.hidden) {
    change();
    return;
  }
  const press = lastPress();
  const x = press ? press.x : window.innerWidth / 2;
  const y = press ? press.y : 0;
  const root = document.documentElement;
  root.setAttribute('data-look-change', 'true');
  const me = ++running;
  let done = false;
  const run = () => { if (!done) { done = true; flushSync(change); } };
  try {
    const vt = doc.startViewTransition(run);
    vt.ready
      .then(() => {
        const r = Math.hypot(Math.max(x, window.innerWidth - x), Math.max(y, window.innerHeight - y));
        root.animate(
          { clipPath: [`circle(0px at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
          { duration: 520, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', pseudoElement: '::view-transition-new(root)' }
        );
      })
      .catch(() => undefined);
    vt.finished.catch(() => undefined).finally(() => { if (me === running) root.removeAttribute('data-look-change'); });
  } catch {
    root.removeAttribute('data-look-change');
    if (!done) change();
  }
}
