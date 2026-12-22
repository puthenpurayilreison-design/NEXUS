import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Tool3D, tool3dWorks } from '../../tool3d/Tool3D';
import type { CoverData } from '../../tool3d/list';
import type { SupportedPlatformLogoId } from '../../utils/platformDetect';

const COLORS: Record<SupportedPlatformLogoId, string[]> = {
  youtube: ['#ff3b3b', '#ffb3a8'],
  tiktok: ['#25f4ee', '#fe2c55'],
  instagram: ['#fa7e1e', '#d62976'],
  facebook: ['#1877f2', '#8cc2ff'],
  x: ['#aab4c4', '#e7e9ea'],
};
/** the light has run over the finished cover */
const STAYS_MS = 2700;

/** A small copy of the finished cover flies to the button of the library, where the file is now. */
function flyToLibrary(from: HTMLElement): void {
  const to = document.querySelector<HTMLElement>('[data-testid="media-tab-history"]');
  const img = from.querySelector<HTMLImageElement>('.md-art-img img');
  if (!to || !img || document.hidden) return;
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
      { transform: 'perspective(900px) translate(0, 0) scale(1)', opacity: 0.95 },
      { transform: `perspective(900px) translate(${dx * 0.18}px, ${dy * 0.1 - 24}px) scale(0.62) rotateY(-24deg) rotateZ(-4deg)`, opacity: 1, offset: 0.34 },
      { transform: `perspective(900px) translate(${dx}px, ${dy}px) scale(${s}) rotateY(12deg) rotateZ(5deg)`, opacity: 0.25 },
    ],
    { duration: 900, easing: 'cubic-bezier(0.5, 0, 0.2, 1)', fill: 'forwards' }
  );
  const end = (): void => card.remove();
  fly.onfinish = () => {
    end();
    to.animate([{ scale: 1 }, { scale: 1.12 }, { scale: 1 }], { duration: 360, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' });
  };
  fly.oncancel = end;
}

/** The cover comes back piece by piece, as much of it as has arrived. Over the real cover, which it leaves in place at the end. */
export const CoverBuild: React.FC<{
  url: string | null | undefined;
  platform: SupportedPlatformLogoId | null;
  pct: number | null;
  speed: number;
  done: boolean;
  joining: boolean;
  sound: boolean;
}> = ({ url, platform, pct, speed, done, joining, sound }) => {
  const [works] = useState(tool3dWorks);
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
  const data = useMemo<CoverData>(
    () => ({
      // Through the engine: a picture of another site may not be used as a surface.
      picture: url && /^https?:/i.test(url) ? `./api/live/logo?url=${encodeURIComponent(url)}` : null,
      colors: platform ? COLORS[platform] : ['#338ced', '#7cc4ff'],
      progress: pct === null ? null : pct / 100,
      speed,
      state: done ? 'done' : joining ? 'joining' : 'loading',
      sound,
    }),
    [url, platform, pct, speed, done, joining, sound]
  );
  if (!works || over) return null;
  return (
    <div ref={box} className="md-build" aria-hidden="true">
      <Tool3D id="cover" data={data} testId="media-cover-build" />
    </div>
  );
};
