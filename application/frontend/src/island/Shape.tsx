import React from 'react';

/**
 * The black body. A box whose size is animated makes the browser lay the page out
 * and paint it for every picture. This one is made of four round corners and two
 * bars that are only moved and scaled, which the graphics chip does by itself; the
 * corners stay round at every size.
 */
export const R = 48;

export const Shape = React.forwardRef<HTMLDivElement, { className?: string }>(({ className }, ref) => (
  <div ref={ref} className={`is-shape ${className ?? ''}`} aria-hidden="true">
    <b /><b /><i /><i /><i /><i />
  </div>
));
Shape.displayName = 'Shape';

/** Draws it `w` by `h` with corners of `r`, its upper edge at 0 and its middle at `x`. */
export function shape(el: HTMLElement | null, x: number, w: number, h: number, r: number, more = 0): void {
  if (!el) return;
  const W = Math.max(2, w + more * 2);
  const H = Math.max(2, h + more * 2);
  const c = Math.min(r + more, W / 2, H / 2);
  const left = x - W / 2;
  const top = -more;
  const p = el.children as HTMLCollectionOf<HTMLElement>;
  // Half a pixel over each other, so that no line can be seen between the parts.
  p[0].style.transform = `translate3d(${left}px,${top + c - 0.5}px,0) scale(${W / 100},${Math.max(0.5, H - 2 * c + 1) / 100})`;
  p[1].style.transform = `translate3d(${left + c - 0.5}px,${top}px,0) scale(${Math.max(0.5, W - 2 * c + 1) / 100},${H / 100})`;
  const s = c / R;
  const at = [[left, top], [left + W - 2 * c, top], [left, top + H - 2 * c], [left + W - 2 * c, top + H - 2 * c]];
  for (let i = 0; i < 4; i += 1) p[2 + i].style.transform = `translate3d(${at[i][0]}px,${at[i][1]}px,0) scale(${s})`;
}
