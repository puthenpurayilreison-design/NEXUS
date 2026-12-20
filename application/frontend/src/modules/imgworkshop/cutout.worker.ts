/// <reference lib="webworker" />
/** Runs the background-removal model away from the window, so NEXUS stays smooth while it works. */
import { removeBackground } from '@imgly/background-removal';

/**
 * The small model sometimes leaves faint specks in the background. This keeps the subject:
 * near-clear pixels become clear, and only the parts that are big next to the main one stay.
 */
async function clean(blob: Blob): Promise<Blob> {
  if (typeof OffscreenCanvas === 'undefined') return blob;
  const bmp = await createImageBitmap(blob);
  const { width: w, height: h } = bmp;
  const cv = new OffscreenCanvas(w, h);
  const cx = cv.getContext('2d');
  if (!cx) return blob;
  cx.drawImage(bmp, 0, 0);
  bmp.close();
  const img = cx.getImageData(0, 0, w, h);
  const a = img.data;
  const n = w * h;
  for (let i = 0; i < n; i++) if (a[i * 4 + 3] < 40) a[i * 4 + 3] = 0;
  // Parts that touch (8 neighbours), and how big each is.
  const label = new Int32Array(n);
  const sizes: number[] = [0];
  const stack = new Int32Array(n);
  for (let s = 0; s < n; s++) {
    if (label[s] || !a[s * 4 + 3]) continue;
    const id = sizes.length;
    let top = 0;
    let size = 0;
    stack[top++] = s;
    label[s] = id;
    while (top) {
      const p = stack[--top];
      size++;
      const x = p % w;
      const y = (p - x) / w;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= h) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= w) continue;
          const q = yy * w + xx;
          if (!label[q] && a[q * 4 + 3]) {
            label[q] = id;
            stack[top++] = q;
          }
        }
      }
    }
    sizes.push(size);
  }
  const biggest = Math.max(0, ...sizes);
  if (!biggest) return blob;
  const keep = sizes.map((s) => s >= biggest * 0.02);
  for (let i = 0; i < n; i++) if (label[i] && !keep[label[i]]) a[i * 4 + 3] = 0;
  cx.putImageData(img, 0, 0);
  return cv.convertToBlob({ type: 'image/png' });
}

self.onmessage = async (e: MessageEvent<{ id: number; image: Blob; publicPath: string }>) => {
  const { id, image, publicPath } = e.data;
  try {
    const run = (device: 'gpu' | 'cpu') =>
      removeBackground(image, {
        publicPath,
        model: 'isnet_quint8',
        device,
        output: { format: 'image/png', quality: 1 },
        progress: (key: string, current: number, total: number) => self.postMessage({ id, progress: [key, current, total] }),
      });
    // The graphics card when the computer has one (about a second), else the processor.
    const gpu = 'gpu' in navigator;
    let raw: Blob;
    try {
      raw = await run(gpu ? 'gpu' : 'cpu');
    } catch (err) {
      if (!gpu) throw err;
      raw = await run('cpu');
    }
    let blob = raw;
    try {
      blob = await clean(raw);
    } catch {
      blob = raw;
    }
    self.postMessage({ id, blob });
  } catch (err) {
    self.postMessage({ id, error: err instanceof Error ? err.message : String(err) });
  }
};
