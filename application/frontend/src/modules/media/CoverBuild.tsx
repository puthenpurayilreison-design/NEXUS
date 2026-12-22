/**
 * The cover while its file arrives: under frosted glass, that draws back as far as the download
 * really is. When the file is saved a tick is drawn, and the picture goes to the library.
 */
import React, { useEffect, useRef, useState } from 'react';
import { isMotionDisabled } from '../../utils/motion';

const STAYS_MS = 1700;

/** A small copy of the finished cover goes to the button of the library, where the file is now. */
function flyToLibrary(from: HTMLElement): void {
  const to = document.querySelector<HTMLElement>('[data-testid="media-tab-history"]');
  const img = from.querySelector<HTMLImageElement>('.md-art-img img');
  if (!to || !img || document.hidden || isMotionDisabled()) return;
  const a = from.getBoundingClientRect(), b = to.getBoundingClientRect();
  if (a.bottom < 0 || a.top > window.innerHeight || b.width < 4) return;
  const card = document.createElement('div');
  card.className = 'md-postcard';
  Object.assign(card.style, { left: `${a.left}px`, top: `${a.top}px`, width: `${a.width}px`, height: `${a.height}px` });
  card.append(Object.assign(document.createElement('img'), { src: img.currentSrc || img.src, alt: '' }));
  document.body.append(card);
  const dx = b.left + b.width / 2 - (a.left + a.width / 2), dy = b.top + b.height / 2 - (a.top + a.height / 2);
  const s = Math.max(0.06, 30 / a.width);
  const fly = card.animate(
    [
      { transform: 'translate(0, 0) scale(1)', opacity: 1 },
      { transform: `translate(${dx * 0.3}px, ${dy * 0.42}px) scale(0.56)`, opacity: 1, offset: 0.42 },
      { transform: `translate(${dx}px, ${dy}px) scale(${s})`, opacity: 0.2 },
    ],
    { duration: 680, easing: 'cubic-bezier(0.32, 0.72, 0, 1)', fill: 'forwards' }
  );
  const end = (): void => card.remove();
  fly.onfinish = () => {
    end();
    to.animate([{ scale: 1 }, { scale: 1.07 }, { scale: 1 }], { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  };
  fly.oncancel = end;
}

export const CoverBuild: React.FC<{
  /** 0..100, or null while nothing measures it */
  pct: number | null;
  done: boolean;
  /** the pieces are being put together: everything has arrived */
  joining: boolean;
}> = ({ pct, done, joining }) => {
  // Opened again on something finished long ago: nothing to show.
  const began = useRef(done);
  const [over, setOver] = useState(done);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!done) {
      setOver(false);
      began.current = false;
      return undefined;
    }
    if (began.current) return undefined;
    const t = window.setTimeout(() => {
      const art = box.current?.parentElement;
      setOver(true);
      if (art) window.requestAnimationFrame(() => flyToLibrary(art));
    }, STAYS_MS);
    return () => window.clearTimeout(t);
  }, [done]);
  if (over) return null;
  const at = done || joining ? 100 : Math.min(100, Math.max(0, pct ?? 0));
  return (
    <div ref={box} className="md-build" data-testid="media-cover-build" data-state={done ? 'done' : joining ? 'joining' : pct === null ? 'waiting' : 'loading'} data-at={Math.round(at)} style={{ ['--p' as string]: at }} aria-hidden="true">
      <i className="md-build-frost" />
      <i className="md-build-edge" />
      {done && (
        <span className="md-build-tick">
          <svg viewBox="0 0 24 24" className="nx-draw">
            <path d="M5 12.6l4.6 4.6L19 7.4" />
          </svg>
        </span>
      )}
    </div>
  );
};
