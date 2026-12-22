/** A window that grows out of the picture that was pressed, and goes back into it. */
let from: DOMRect | null = null;

/** Call it just before the window opens. */
export function zoomFrom(el: Element | null | undefined): void {
  const r = el?.getBoundingClientRect();
  from = r && r.width > 8 && r.bottom > 0 && r.top < window.innerHeight ? r : null;
}

const WIDTH: Record<string, number> = { 'max-w-md': 448, 'max-w-lg': 512, 'max-w-2xl': 672, 'max-w-3xl': 768 };

/** Where the next window starts, from the middle of the screen; asked once by the window itself. */
export function takeZoom(maxWidth: string): { x: number; y: number; scale: number } | null {
  const r = from;
  from = null;
  if (!r) return null;
  const w = Math.min(window.innerWidth - 32, WIDTH[maxWidth] ?? 512);
  return { x: r.left + r.width / 2 - window.innerWidth / 2, y: r.top + r.height / 2 - window.innerHeight / 2, scale: Math.min(1, Math.max(0.2, r.width / w)) };
}
