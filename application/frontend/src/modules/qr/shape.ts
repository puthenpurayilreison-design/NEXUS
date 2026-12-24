/** The same outlines the engine draws, for the small pictures of the looks. */
import { openable } from '../../utils/upright';
const GRID = ['1101011', '1011001', '0110110', '1110101', '0010111', '1101100', '1001011'];
const on = (x: number, y: number) => GRID[y]?.[x] === '1';

export function outline(shape: 'square' | 'rounded' | 'dots'): string {
  let d = '';
  for (let y = 0; y < 7; y += 1)
    for (let x = 0; x < 7; x += 1) {
      if (!on(x, y)) continue;
      if (shape === 'square') d += `M${x} ${y}h1v1h-1z`;
      else if (shape === 'dots') d += `M${x + 0.05} ${y + 0.5}a.45 .45 0 1 0 .9 0a.45 .45 0 1 0-.9 0z`;
      else {
        const [up, right, down, left] = [on(x, y - 1), on(x + 1, y), on(x, y + 1), on(x - 1, y)];
        d += `M${x} ${y + 0.5}`;
        d += !up && !left ? 'a.5 .5 0 0 1 .5-.5' : 'v-.5h.5';
        d += !up && !right ? 'a.5 .5 0 0 1 .5 .5' : 'h.5v.5';
        d += !down && !right ? 'a.5 .5 0 0 1-.5 .5' : 'v.5h-.5';
        d += !down && !left ? 'a.5 .5 0 0 1-.5-.5z' : 'h-.5z';
      }
    }
  return d;
}

/**
 * Any picture this window can show, as a PNG of at most 600 pixels: drawings
 * and new formats work as a logo, and a large photo does not make the code
 * file ten megabytes big.
 */
export async function logoOf(given: File): Promise<string> {
  const file = await openable(given);
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const [w, h] = [img.naturalWidth || 600, img.naturalHeight || 600];
    const k = file.type === 'image/svg+xml' ? 600 / Math.max(w, h) : Math.min(1, 600 / Math.max(w, h));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k));
    c.height = Math.max(1, Math.round(h * k));
    const g = c.getContext('2d');
    if (!g) throw new Error('No canvas');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
