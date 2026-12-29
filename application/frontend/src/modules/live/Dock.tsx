/** NEXUS LIVE over the other tools: the channel with sound in a small window. It is thrown into a corner like the one of an
 *  iPhone, grows with a double click, and leads back to the page. */
import React, { useEffect, useRef, useState } from 'react';
import { animate, motion, useMotionValue } from 'framer-motion';
import { CircleAlert, Maximize2, Pause, Play, Volume2, VolumeX, X } from 'lucide-react';
import { Busy } from '../../components/sea';
import { isMotionDisabled, SPRING } from '../../utils/motion';
import { Film } from './Stage';
import { closeAll, retry, setMuted, setSmall, toggle, useWall } from './wall';
import '../../styles/live-dock.css';

type Corner = 'tl' | 'tr' | 'bl' | 'br';
const KEY = 'nexus.live.dock';
const kept = (): { corner: Corner; wide: boolean } => { try { const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<{ corner: Corner; wide: boolean }>; return { corner: v.corner && ['tl', 'tr', 'bl', 'br'].includes(v.corner) ? v.corner : 'br', wide: v.wide === true }; } catch { return { corner: 'br', wide: false }; } };

const Dock: React.FC<{ go: () => void }> = ({ go }) => {
  const wall = useWall();
  const [place, setPlace] = useState(kept);
  const [pip, setPip] = useState(() => Boolean(document.pictureInPictureElement));
  const box = useRef<HTMLDivElement>(null);
  const x = useMotionValue(0), y = useMotionValue(0);
  const s = wall.screens.find((v) => v.id === wall.loud) ?? wall.screens[0];
  useEffect(() => { setSmall(true); return () => setSmall(false); }, []);
  useEffect(() => {
    const look = () => setPip(Boolean(document.pictureInPictureElement));
    document.addEventListener('enterpictureinpicture', look, true);
    document.addEventListener('leavepictureinpicture', look, true);
    return () => { document.removeEventListener('enterpictureinpicture', look, true); document.removeEventListener('leavepictureinpicture', look, true); };
  }, []);
  const keep = (p: Partial<typeof place>) => setPlace((o) => { const n = { ...o, ...p }; try { localStorage.setItem(KEY, JSON.stringify(n)); } catch { /* as long as the window */ } return n; });
  if (!s || pip) return null; // it floats over the whole computer already
  /** Where it was let go, and how fast it went: the corner it was meant for. */
  const land = (v: { x: number; y: number }) => {
    const r = box.current?.getBoundingClientRect();
    if (!r) return;
    const cx = r.left + r.width / 2 + v.x * 0.18, cy = r.top + r.height / 2 + v.y * 0.18;
    const corner = `${cy < window.innerHeight / 2 ? 't' : 'b'}${cx < window.innerWidth / 2 ? 'l' : 'r'}` as Corner;
    // The place changes at once and the way there is what moves.
    keep({ corner });
    requestAnimationFrame(() => {
      const n = box.current?.getBoundingClientRect();
      if (!n) return;
      const dx = r.left - (n.left - x.get()), dy = r.top - (n.top - y.get());
      if (isMotionDisabled()) { x.set(0); y.set(0); return; }
      x.set(dx); y.set(dy);
      void animate(x, 0, { type: 'spring', ...SPRING.move, velocity: v.x });
      void animate(y, 0, { type: 'spring', ...SPRING.move, velocity: v.y });
    });
  };
  return (
    <motion.div ref={box} className="ld nx-night" data-corner={place.corner} data-wide={place.wide || undefined} data-testid="live-dock" role="group" aria-label={`TV: ${s.channel.name}`} style={{ x, y }} drag dragMomentum={false} onDragEnd={(_, i) => land(i.velocity)} onDoubleClick={() => keep({ wide: !place.wide })} initial={isMotionDisabled() ? false : { opacity: 0, scale: 0.86 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', ...SPRING.move }}>
      <Film id={s.id} />
      {s.status !== 'playing' && !s.paused && <span className="ld-mid">{s.status === 'error' ? <button type="button" onClick={() => retry(s.id)}><CircleAlert size={18} /> Try again</button> : <Busy size={24} />}</span>}
      <div className="ld-top"><b>{s.channel.name}</b><button type="button" aria-label="Close the TV" title="Close" data-testid="live-dock-close" onClick={closeAll}><X size={16} /></button></div>
      <div className="ld-bar">
        <button type="button" aria-label={s.paused ? 'Play' : 'Pause'} title={s.paused ? 'Play' : 'Pause'} data-testid="live-dock-pause" onClick={() => toggle()}>{s.paused ? <Play size={18} fill="currentColor" /> : <Pause size={18} fill="currentColor" />}</button>
        <button type="button" aria-label="Mute" aria-pressed={wall.muted} title="Mute" onClick={() => setMuted(!wall.muted)}>{wall.muted ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>
        <i />
        <button type="button" aria-label="Back to NEXUS LIVE" title="Back to NEXUS LIVE" data-testid="live-dock-back" onClick={go}><Maximize2 size={16} /></button>
      </div>
    </motion.div>
  );
};
export default Dock;
