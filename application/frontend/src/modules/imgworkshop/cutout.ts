/** Background removal on this computer: IMG.LY's model (isnet_quint8) and ONNX Runtime Web (WebGPU or CPU), both
 *  shipped inside NEXUS under /imgly/ (scripts/imgly-assets.mjs), run in a Web Worker so the
 *  window never freezes. Nothing is downloaded. */
type Reply = { id: number; blob?: Blob; error?: string; progress?: [string, number, number] };
let worker: Worker | null = null;
let next = 0;
const waiting = new Map<number, { ok: (b: Blob) => void; no: (e: Error) => void; progress?: (part: number, what: string) => void; seen: Map<string, number> }>();

function get(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./cutout.worker.ts', import.meta.url), { type: 'module', name: 'nexus-cutout' });
  worker.onmessage = (e: MessageEvent<Reply>) => {
    const w = waiting.get(e.data.id);
    if (!w) return;
    if (e.data.progress) {
      const [key, current, total] = e.data.progress;
      if (total) w.seen.set(key, current / total);
      const parts = [...w.seen.values()];
      w.progress?.(parts.reduce((a, b) => a + b, 0) / Math.max(parts.length, 1), key.includes('model') ? 'Reading the model' : 'Getting ready');
      return;
    }
    waiting.delete(e.data.id);
    if (e.data.blob) w.ok(e.data.blob);
    else w.no(new Error(e.data.error || 'The background could not be removed.'));
  };
  worker.onerror = (e) => {
    for (const w of waiting.values()) w.no(new Error(e.message || 'The background remover stopped.'));
    waiting.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
}

/** Takes the background away; `progress` gets 0..1 while the model is being read. */
export function cutout(image: Blob, progress?: (part: number, what: string) => void): Promise<Blob> {
  return new Promise((ok, no) => {
    const id = ++next;
    waiting.set(id, { ok, no, progress, seen: new Map() });
    get().postMessage({ id, image, publicPath: new URL('/imgly/', window.location.href).href });
  });
}

/** Starts the worker before it is needed, so the first cut begins sooner. */
export const warm = () => void get();
