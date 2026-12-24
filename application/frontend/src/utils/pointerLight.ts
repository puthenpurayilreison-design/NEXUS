/**
 * Where the pointer is, for two things:
 *  - a light behind the glass, and the edge of the card under it that catches it (`--lit-x`, `--lit-y`, see glass.css);
 *  - windows and theme changes start from the last press (`lastPress`).
 */
let press = { x: 0, y: 0, at: -1e9 };

/** The last press, if it happened just now. */
export function lastPress(): { x: number; y: number } | null {
  return performance.now() - press.at < 900 ? { x: press.x, y: press.y } : null;
}

if (typeof window !== 'undefined') {
  window.addEventListener(
    'pointerdown',
    (e) => {
      press = { x: e.clientX, y: e.clientY, at: performance.now() };
    },
    true
  );
}

const SURFACES = '.nx-card, .hw-card, .nexus-card-standard, .nexus-floating-surface, .md-stage';
/** How far from the pointer an edge still catches its light. */
const REACH = 220;

/**
 * The light behind the glass follows the hand: one round light (`.gl-hand`, GlassLights.tsx) that only changes place,
 * which costs the graphics chip a moment and the page nothing. The edge of a card is drawn again only while the pointer
 * is close to it. Never write a variable that is inherited on a card at every movement: a card holds a whole page, and
 * the browser works out the style of everything in it again (30 ms for each movement, measured).
 */
export function startPointerLight(): () => void {
  if (!window.matchMedia('(hover: hover)').matches) return () => undefined;
  const lit = new Set<HTMLElement>();
  let raf = 0;
  let event: PointerEvent | null = null;
  let hand: HTMLElement | null = null;
  const paint = () => {
    raf = 0;
    if (!event || document.documentElement.dataset.glassTheme !== 'true') return;
    const { clientX: x, clientY: y } = event;
    if (!hand?.isConnected) hand = document.querySelector<HTMLElement>('.gl-hand');
    if (hand) {
      hand.style.transform = `translate3d(${x}px, ${y}px, 0)`;
      if (!hand.dataset.on) hand.dataset.on = 'true';
    }
    const now: HTMLElement[] = [];
    for (let el = (event.target as Element | null)?.closest?.(SURFACES) as HTMLElement | null; el; el = el.parentElement?.closest(SURFACES) as HTMLElement | null) {
      const box = el.getBoundingClientRect();
      const [left, top] = [x - box.left, y - box.top];
      if (Math.min(left, top, box.right - x, box.bottom - y) > REACH) continue;
      el.style.setProperty('--lit-x', `${Math.round(left)}px`);
      el.style.setProperty('--lit-y', `${Math.round(top)}px`);
      if (!el.dataset.lit) el.dataset.lit = 'true';
      now.push(el);
    }
    for (const old of lit) if (!now.includes(old)) delete old.dataset.lit;
    lit.clear();
    now.forEach((e) => lit.add(e));
  };
  const move = (e: PointerEvent) => {
    event = e;
    if (!raf) raf = requestAnimationFrame(paint);
  };
  window.addEventListener('pointermove', move, { passive: true });
  return () => {
    window.removeEventListener('pointermove', move);
    if (raf) cancelAnimationFrame(raf);
  };
}
