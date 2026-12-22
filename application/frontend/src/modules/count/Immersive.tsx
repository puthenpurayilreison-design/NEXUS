/** NX COUNT: one countdown over the whole window, with everything that belongs to it. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, PartyPopper, Pencil, X } from 'lucide-react';
import { isDialogOpen } from '../../components/GlassUI';
import { Clock } from './Clock';
import { ICONS } from './Editor';
import { dayText, everySecond, labelOf, left, turnText, type Count, type Stop } from './model';
import { party } from './party';
import { Scene } from './Scene';

const stopAt = (s: Stop): number => {
  const [y, m, d] = s.date.split('-').map(Number);
  const [h, n] = (s.time ?? '0:0').split(':').map(Number);
  return new Date(y, m - 1, d, h, n).getTime();
};
/** The same reckoning as the large digits. */
const stopLeft = (s: Stop, now: number): string => {
  const at = stopAt(s);
  if (now >= at) return new Date(now).toDateString() === new Date(at).toDateString() ? 'Today' : 'Past';
  const { d, h, m } = left(at, now);
  const n = (v: number, one: string) => `${v} ${one}${v === 1 ? '' : 's'}`;
  return d ? n(d, 'day') : h ? n(h, 'hour') : n(Math.max(1, m), 'minute');
};

/** Celebrated once per moment, also if the view is opened again. */
const done = new Set<string>();

export const Immersive: React.FC<{ c: Count; dir: string; still: boolean; more: boolean; onStep: (by: number) => void; onEdit: () => void; onClose: () => void }> = ({ c, dir, still, more, onStep, onEdit, onClose }) => {
  const root = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [full, setFull] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [over, setOver] = useState(() => Date.now() >= c.target_ms && Date.now() < c.until_ms);
  const Icon = ICONS[c.category];

  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    root.current?.focus({ preventScroll: true });
    return () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      before?.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (isDialogOpen()) return;
      if (e.key === 'Escape') onClose();
      else if (e.key === 'ArrowRight' && more) onStep(1);
      else if (e.key === 'ArrowLeft' && more) onStep(-1);
      else if (e.key === 'Tab') {
        const stops = [...(root.current?.querySelectorAll<HTMLElement>('button') ?? [])];
        const at = stops.indexOf(document.activeElement as HTMLElement);
        stops[(at + (e.shiftKey ? -1 : 1) + stops.length) % stops.length]?.focus();
      } else return;
      e.preventDefault();
      e.stopPropagation();
    };
    const size = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', key, true);
    document.addEventListener('fullscreenchange', size);
    return () => {
      window.removeEventListener('keydown', key, true);
      document.removeEventListener('fullscreenchange', size);
    };
  }, [more, onStep, onClose]);

  // The buttons leave when nobody moves.
  useEffect(() => {
    let t = 0;
    const move = () => {
      setQuiet(false);
      window.clearTimeout(t);
      t = window.setTimeout(() => setQuiet(true), 3500);
    };
    move();
    for (const k of ['pointermove', 'pointerdown', 'keydown'] as const) window.addEventListener(k, move);
    return () => {
      window.clearTimeout(t);
      for (const k of ['pointermove', 'pointerdown', 'keydown'] as const) window.removeEventListener(k, move);
    };
  }, []);

  useEffect(() => {
    let stop = () => {};
    const off = everySecond((now) => {
      const is = now >= c.target_ms && now < c.until_ms;
      setOver(is);
      const mark = `${c.id}:${c.target_ms}`;
      if (!is || done.has(mark)) return;
      done.add(mark);
      if (!still && !c.from_vault) stop = party(canvas.current);
    });
    return () => {
      off();
      stop();
    };
  }, [c.id, c.target_ms, c.until_ms, c.from_vault, still]);

  const facts = [turnText(c), c.place, c.film?.director && `Directed by ${c.film.director}`].filter(Boolean);
  const now = Date.now();
  return createPortal(
    <div ref={root} tabIndex={-1} className="nc-full" role="dialog" aria-modal="true" aria-label={c.title} data-cat={c.category} data-look={c.look || undefined} data-quiet={quiet} data-still={still} data-testid="count-immersive">
      <div className="nc-full-in" key={c.id}>
        <Scene c={c} dir={dir} large />
        <div className="nc-full-text">
          <p className="nc-kind"><Icon className="w-4 h-4" /> {labelOf(c.category)}</p>
          <h2>{c.title}</h2>
          <p className="nc-when">{dayText(c, true)}</p>
          {facts.length > 0 && <p className="nc-facts">{facts.join(' · ')}</p>}
          <Clock c={c} big />
          {c.stops.length > 0 && (
            <ul className="nc-steps">
              {[{ title: 'Departure', date: c.target_date, time: c.time }, ...c.stops].sort((a, b) => stopAt(a) - stopAt(b)).map((s, i) => (
                <li key={i} data-past={stopAt(s) + 86_400_000 < now}><strong>{s.title || 'Date'}</strong><span>{dayText({ target_date: s.date, time: s.time, zone: null })}</span><em>{stopLeft(s, now)}</em></li>
              ))}
            </ul>
          )}
          {(c.note || c.film?.overview) && <p className="nc-note">{c.note || c.film?.overview}</p>}
        </div>
      </div>
      <canvas ref={canvas} aria-hidden="true" />
      <div className="nc-full-do">
        {over && !still && !c.from_vault && <button type="button" aria-label="Celebrate again" title="Celebrate again" onClick={() => party(canvas.current)}><PartyPopper size={18} /></button>}
        <button type="button" aria-label="Edit" title="Edit" onClick={onEdit}><Pencil size={17} /></button>
        <button type="button" aria-label={full ? 'Leave full screen' : 'Full screen'} title={full ? 'Leave full screen' : 'Full screen'} onClick={() => void (full ? document.exitFullscreen() : root.current?.requestFullscreen?.())?.catch(() => undefined)}>{full ? <Minimize2 size={17} /> : <Maximize2 size={17} />}</button>
        <button type="button" aria-label="Close" title="Close" data-testid="count-immersive-close" onClick={onClose}><X size={19} /></button>
      </div>
      {more && (
        <>
          <button type="button" className="nc-full-step" data-side="left" aria-label="The one before" onClick={() => onStep(-1)}><ChevronLeft size={24} /></button>
          <button type="button" className="nc-full-step" data-side="right" aria-label="The next one" onClick={() => onStep(1)}><ChevronRight size={24} /></button>
        </>
      )}
    </div>,
    document.body
  );
};
