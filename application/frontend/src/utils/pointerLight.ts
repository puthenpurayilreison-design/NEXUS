/**
 * Where the pointer is, for two things:
 *  - the edge of the glass under it lights up (`--gx`, `--gy`, see glass.css);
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

const SURFACES = '.nx-card, .nexus-card-standard, .nexus-floating-surface, .md-stage';

export function startPointerLight(): () => void {
  if (!window.matchMedia('(hover: hover)').matches) return () => undefined;
  const lit = new Set<HTMLElement>();
  let raf = 0;
  let event: PointerEvent | null = null;
  const paint = () => {
    raf = 0;
    if (!event || document.documentElement.dataset.glassTheme !== 'true') return;
    const now = new Set<HTMLElement>();
    let el = (event.target as Element | null)?.closest?.(SURFACES) as HTMLElement | null;
    while (el) {
      const box = el.getBoundingClientRect();
      el.style.setProperty('--gx', `${Math.round(event.clientX - box.left)}px`);
      el.style.setProperty('--gy', `${Math.round(event.clientY - box.top)}px`);
      el.dataset.lit = 'true';
      now.add(el);
      el = el.parentElement?.closest(SURFACES) as HTMLElement | null;
    }
    for (const old of lit) if (!now.has(old)) delete old.dataset.lit;
    lit.clear();
    now.forEach((x) => lit.add(x));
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
