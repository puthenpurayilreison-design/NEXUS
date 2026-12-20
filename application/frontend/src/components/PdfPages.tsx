import React, { useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';

/** One page, drawn when it comes near the visible part of the list. */
const Page: React.FC<{ doc: PDFDocumentProxy; n: number; guess: number }> = ({ doc, n, guess }) => {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(guess);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setNear(true), { rootMargin: '700px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => {
    if (!near) return undefined;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    let gone = false;
    void (async () => {
      const page = await doc.getPage(n);
      const one = page.getViewport({ scale: 1 });
      if (gone || !canvas.current || !box.current) return;
      setRatio(one.width / one.height);
      const width = Math.min(1500, box.current.clientWidth * Math.min(2, window.devicePixelRatio || 1));
      const view = page.getViewport({ scale: width / one.width });
      const c = canvas.current;
      c.width = Math.round(view.width);
      c.height = Math.round(view.height);
      const ctx = c.getContext('2d', { alpha: false });
      if (!ctx) return;
      task = page.render({ canvas: c, canvasContext: ctx, viewport: view, background: 'rgb(255,255,255)' });
      await task.promise.catch(() => undefined);
    })().catch(() => undefined);
    return () => {
      gone = true;
      task?.cancel();
    };
  }, [near, doc, n]);
  return (
    <div ref={box} className="nx-pdf-page" style={{ aspectRatio: String(ratio) }}>
      <canvas ref={canvas} />
    </div>
  );
};

/** A PDF to scroll through, drawn by NEXUS itself, so it looks the same everywhere. */
export const PdfPages: React.FC<{ src: string; onFailed: () => void }> = ({ src, onFailed }) => {
  const [doc, setDoc] = useState<PDFDocumentProxy | null>(null);
  const [guess, setGuess] = useState(0.707);
  const failed = useRef(onFailed);
  failed.current = onFailed;
  useEffect(() => {
    let gone = false;
    let mine: PDFDocumentProxy | null = null;
    void (async () => {
      try {
        const [{ loadPdfDocument }, data] = await Promise.all([
          import('../utils/pdfRenderer'),
          fetch(src).then((r) => {
            if (!r.ok) throw new Error(String(r.status));
            return r.arrayBuffer();
          }),
        ]);
        mine = await loadPdfDocument(data);
        if (gone) {
          void mine.loadingTask.destroy();
          return;
        }
        const v = (await mine.getPage(1)).getViewport({ scale: 1 });
        if (gone) return;
        setGuess(v.width / v.height);
        setDoc(mine);
      } catch {
        if (!gone) failed.current();
      }
    })();
    return () => {
      gone = true;
      void mine?.loadingTask.destroy();
    };
  }, [src]);
  return (
    <div className="nx-pdf" data-testid="pdf-pages" tabIndex={0} aria-label="Pages of the PDF">
      {doc ? (
        Array.from({ length: doc.numPages }, (_, i) => <Page key={i} doc={doc} n={i + 1} guess={guess} />)
      ) : (
        <div className="nx-pdf-page nx-pdf-wait" style={{ aspectRatio: '0.707' }} />
      )}
    </div>
  );
};
