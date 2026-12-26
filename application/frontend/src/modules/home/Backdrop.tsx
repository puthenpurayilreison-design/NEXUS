/**
 * What lies behind the tools, also behind the sidebar: the background of the tool that is open, or of the whole app
 * (Settings › Background). A page of Home can have one of its own. It does not move.
 */
import React, { useEffect, useLayoutEffect, useRef } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { getFileUrl } from '../../api/client';
import { isMotionDisabled } from '../../utils/motion';
import { lookOf, type Wall } from './board';
import { homeNow, loadHome, pageNow, useHomeStore, wallOf } from './store';

/** How much of a veil the words need at least over a picture this light, so that they can always be read. */
export function leastVeil(light: number, mode: 'dark' | 'light'): number {
  const v = mode === 'dark' ? 1 - 74 / Math.max(1, light) : (212 - light) / Math.max(1, 250 - light);
  return Math.min(0.86, Math.max(0, v));
}
/** The ones made of colours are all about this dark. */
const DARK = 58;
export const veilOf = (w: Wall, mode: 'dark' | 'light'): number => {
  const least = leastVeil(w.back === 'photo' ? w.photo?.light ?? 128 : DARK, mode);
  return least + (1 - least) * (w.veil / 100) * 0.9;
};

const Shown: React.FC<{ look: Wall; veil: number; own: boolean }> = ({ look, veil, own }) => {
  const dir = useHomeStore((s) => s.dir), photo = look.back === 'photo' ? look.photo : null;
  return (
    <motion.div className="hb" data-back={photo ? 'photo' : look.back} data-blur={look.blur || undefined} data-own={own || undefined} aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: isMotionDisabled() ? 0 : 0.24 }}>
      {/* The soft one is a few pixels, enlarged: blurred, and nothing has to be blurred. */}
      {photo && <img src={getFileUrl(`${dir}/${look.blur ? photo.soft : photo.name}`, true)} alt="" draggable={false} data-blur={look.blur || undefined} />}
      {veil > 0 && <i style={{ opacity: veil }} />}
    </motion.div>
  );
};

/** One for the whole app, in App.tsx. `page`: the tool that is open. */
export const Backdrop: React.FC<{ page: string; mode: 'dark' | 'light' }> = ({ page, mode }) => {
  const home = useHomeStore((s) => s.home), here = page === 'home' ? pageNow(home) : null;
  useEffect(() => { if (!homeNow().home) void loadHome(true); }, []);
  // The pictures of the other tools are read before anybody opens them: a page never waits for its background.
  const dir = useHomeStore((s) => s.dir), ready = useRef(new Map<string, HTMLImageElement>());
  useEffect(() => {
    const want = new Set(Object.values(home?.backs ?? {}).flatMap((w) => (w.back === 'photo' && w.photo ? [getFileUrl(`${dir}/${w.blur ? w.photo.soft : w.photo.name}`, true)] : [])).slice(0, 6));
    for (const k of ready.current.keys()) if (!want.has(k)) ready.current.delete(k);
    const t = window.setTimeout(() => want.forEach((url) => {
      if (ready.current.has(url)) return;
      const img = new Image();
      img.src = url;
      ready.current.set(url, img);
      void img.decode().catch(() => undefined);
    }), 700);
    return () => window.clearTimeout(t);
  }, [home?.backs, dir]);
  // A page of Home with a background of its own: its words have their own colours, so the veil is only the one chosen.
  const mine = here && lookOf(here), own = mine?.back && (mine.back !== 'photo' || mine.photo) ? mine : null;
  const wall = own ?? wallOf(home, page), on = Boolean(wall.back && (wall.back !== 'photo' || wall.photo));
  useLayoutEffect(() => {
    document.documentElement.toggleAttribute('data-wall', on);
    return () => document.documentElement.removeAttribute('data-wall');
  }, [on]);
  return (
    <div className="nx-back" aria-hidden="true">
    <AnimatePresence initial={false}>
      {on && <Shown key={`${wall.back}${wall.photo && wall.back === 'photo' ? wall.photo.name : ''}${wall.blur}${own ? 'own' : ''}`} look={wall} own={Boolean(own)} veil={own ? (wall.back === 'photo' ? wall.veil / 100 : 0) : veilOf(wall, mode)} />}
    </AnimatePresence>
    </div>
  );
};
