/**
 * A photo can say that it lies on its side, and the browser turns JPEG, PNG and AVIF by itself. A WebP it leaves lying: here it is
 * turned before anybody paints on it, cuts it out or puts it on a poster. The day the browser learns it, this file does nothing.
 */

/** Two pixels, red and blue, lying on their side. */
const LYING = 'UklGRlIAAABXRUJQVlA4WAoAAAAIAAAAAQAAAAAAVlA4TBEAAAAvAQAAAA8Q87//8x8OMqL/AQBFWElGGgAAAE1NACoAAAAIAAEBEgADAAAAAQAGAAAAAAAA';
let learned: Promise<boolean> | null = null;
const browserTurns = (): Promise<boolean> => (learned ??= createImageBitmap(new Blob([Uint8Array.from(atob(LYING), (c) => c.charCodeAt(0))], { type: 'image/webp' })).then((b) => b.height > b.width, () => true));

/** How a WebP lies, as EXIF numbers it: 1 is upright. */
export async function lies(blob: Blob): Promise<number> {
  const part = async (from: number, n: number) => new DataView(await blob.slice(from, from + n).arrayBuffer());
  const word = (v: DataView, at: number) => (v.byteLength >= at + 4 ? String.fromCharCode(v.getUint8(at), v.getUint8(at + 1), v.getUint8(at + 2), v.getUint8(at + 3)) : '');
  const head = await part(0, 21);
  if (word(head, 0) !== 'RIFF' || word(head, 8) !== 'WEBP' || word(head, 12) !== 'VP8X' || !(head.getUint8(20) & 8)) return 1;
  for (let at = 12, k = 0; at + 8 <= blob.size && k < 4096; k += 1) {
    const h = await part(at, 8), size = h.getUint32(4, true);
    if (word(h, 0) !== 'EXIF') {
      at += 8 + size + (size & 1);
      continue;
    }
    let v = await part(at + 8, Math.min(size, 65_536));
    if (word(v, 0) === 'Exif') v = new DataView(v.buffer, 6);
    const small = v.getUint16(0) === 0x4949, first = v.getUint32(4, small), n = v.getUint16(first, small);
    for (let i = 0; i < n; i += 1) if (v.getUint16(first + 2 + i * 12, small) === 0x0112) return v.getUint16(first + 10 + i * 12, small);
    return 1;
  }
  return 1;
}

/** The same file, or an upright PNG of it. */
export async function upright<T extends Blob>(blob: T): Promise<T | File> {
  const o = await lies(blob).catch(() => 1);
  if (o < 2 || o > 8 || (await browserTurns())) return blob;
  const b = await createImageBitmap(blob), { width: w, height: h } = b, c = document.createElement('canvas');
  [c.width, c.height] = o > 4 ? [h, w] : [w, h];
  const ctx = c.getContext('2d')!;
  ctx.setTransform(...([[1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]] as [number, number, number, number, number, number][])[o - 1]);
  ctx.drawImage(b, 0, 0);
  b.close();
  const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, 'image/png'));
  return png ? new File([png], ('name' in blob ? String(blob.name) : 'picture.webp').replace(/\.webp$/i, '.png'), { type: 'image/png' }) : blob;
}
