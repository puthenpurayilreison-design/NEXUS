/**
 * Liquid Glass: the edge of a small pane bends what passes behind it, as thick glass does.
 *
 * A picture of the bend is made for the exact size of the pane (red moves sideways, green up and
 * down) and an SVG filter uses it on the backdrop. Only Chromium can do that; elsewhere, and in
 * the themes without glass, the pane keeps the plain blur of its style: the CSS reads
 * `var(--liquid, blur(…))`. For panes that lie over something: bars, menus, controls on a film.
 */
const NS = 'http://www.w3.org/2000/svg';
let works: boolean | null = null;
const able = (): boolean =>
  (works ??= typeof CSS !== 'undefined' && CSS.supports('backdrop-filter', 'url(#a)') && /Chrome\//.test(navigator.userAgent));

let home: SVGSVGElement | null = null;
let count = 0;

/** The bend: nothing in the middle, stronger and stronger toward the edge. */
function lens(w: number, h: number, r: number, edge: number): string {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  const img = g.createImageData(w, h);
  const hx = w / 2, hy = h / 2;
  for (let y = 0, i = 0; y < h; y += 1)
    for (let x = 0; x < w; x += 1, i += 4) {
      const px = x + 0.5 - hx, py = y + 0.5 - hy;
      const qx = Math.abs(px) - hx + r, qy = Math.abs(py) - hy + r;
      const ox = Math.max(qx, 0), oy = Math.max(qy, 0), len = Math.hypot(ox, oy);
      const depth = r - len - Math.min(Math.max(qx, qy), 0); // how far inside the edge
      let nx = 0, ny = 0;
      if (len > 0) {
        nx = ox / len;
        ny = oy / len;
      } else if (qx > qy) nx = 1;
      else ny = 1;
      const k = Math.max(0, 1 - Math.max(0, depth) / edge);
      const bend = k * k * (3 - 2 * k) * 127;
      img.data[i] = 128 - Math.sign(px) * nx * bend;
      img.data[i + 1] = 128 - Math.sign(py) * ny * bend;
      img.data[i + 2] = 128;
      img.data[i + 3] = 255;
    }
  g.putImageData(img, 0, 0);
  return c.toDataURL();
}

/** Makes `el` liquid glass for as long as it lives. Gives back how to stop. */
export function liquid(el: HTMLElement | null, o: { edge?: number; bend?: number; blur?: number } = {}): () => void {
  if (!el || !able()) return () => undefined;
  const id = `nx-liquid-${(count += 1)}`;
  if (!home) {
    home = document.createElementNS(NS, 'svg');
    home.setAttribute('aria-hidden', 'true');
    home.style.cssText = 'position:absolute;width:0;height:0;pointer-events:none';
    document.body.append(home);
  }
  const f = document.createElementNS(NS, 'filter');
  f.id = id;
  home.append(f);
  let last = '';
  const make = (): void => {
    const w = Math.round(el.offsetWidth), h = Math.round(el.offsetHeight);
    // Large panes would cost more than they show.
    if (w < 24 || h < 24 || w * h > 260_000) {
      el.style.removeProperty('--liquid');
      last = '';
      return;
    }
    const key = `${w}x${h}`;
    if (key === last) return;
    last = key;
    const r = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
    const edge = Math.min(o.edge ?? 14, h / 2);
    for (const [k, v] of Object.entries({ x: 0, y: 0, width: w, height: h, filterUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB' })) f.setAttribute(k, String(v));
    f.innerHTML =
      `<feGaussianBlur in="SourceGraphic" stdDeviation="${o.blur ?? 5}" result="b"/>` +
      `<feImage href="${lens(w, h, r, edge)}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="none" result="m"/>` +
      `<feDisplacementMap in="b" in2="m" scale="${o.bend ?? 44}" xChannelSelector="R" yChannelSelector="G" result="d"/>` +
      `<feColorMatrix in="d" type="saturate" values="1.5"/>`;
    el.style.setProperty('--liquid', `url(#${id})`);
  };
  make();
  const ro = new ResizeObserver(make);
  ro.observe(el);
  return () => {
    ro.disconnect();
    f.remove();
    el.style.removeProperty('--liquid');
  };
}

/** For a `ref`: glass while the element is on the page. */
export const liquidRef = (o?: Parameters<typeof liquid>[1]) => (el: HTMLElement | null) => (el ? liquid(el, o) : undefined);
