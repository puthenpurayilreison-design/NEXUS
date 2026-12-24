/** One page as large as it is needed, drawn sharp for this screen; the old picture stays, stretched, until the new one is ready. */
import React, { useEffect, useRef } from 'react';
import type { PdfDoc } from '../doc';

export const PageCanvas: React.FC<{ doc: PdfDoc; n: number; width: number; onFail: (e: unknown) => void }> = ({ doc, n, width, onFail }) => {
  const canvas = useRef<HTMLCanvasElement>(null), fail = useRef(onFail);
  fail.current = onFail;
  const sharp = Math.round(width * Math.min(3, window.devicePixelRatio || 1));
  useEffect(() => {
    let off = false, task: { cancel: () => void; promise: Promise<unknown> } | null = null;
    const t = window.setTimeout(() => void (async () => {
      try {
        const page = await (await doc.art.whole()).getPage(n);
        if (off) return;
        const base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: Math.min(sharp / base.width, 8000 / Math.max(base.width, base.height)) });
        const c = document.createElement('canvas');
        c.width = Math.round(viewport.width); c.height = Math.round(viewport.height);
        // The boxes of a form are drawn by the page of NEXUS, so that they can be written in.
        task = page.render({ canvas: c, viewport, annotationMode: 1, intent: 'display' } as unknown as Parameters<typeof page.render>[0]);
        await task.promise;
        const to = canvas.current;
        if (off || !to) return;
        to.width = c.width; to.height = c.height;
        to.getContext('2d')!.drawImage(c, 0, 0);
        to.dataset.page = String(n);
      } catch (e) { if (!off && (e as Error)?.name !== 'RenderingCancelledException') fail.current(e); }
    })(), 40);
    return () => { off = true; window.clearTimeout(t); task?.cancel(); };
  }, [doc, n, sharp]);
  return <canvas ref={canvas} data-testid="write-canvas" aria-label={`Page ${n}`} role="img" />;
};
