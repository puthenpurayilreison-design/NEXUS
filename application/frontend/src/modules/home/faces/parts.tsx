/** What the widgets of Home have in common: what each one is given, its heading, and small readers of the clock. */
import React, { useLayoutEffect, useRef } from 'react';
import type { ModuleId } from '../../../types/nexus';
import { LANG } from '../../../utils/lang';
import { everySecond } from '../../count/model';
import type { Options } from '../board';

export interface FaceProps {
  id: string;
  options: Options;
  /** Keeps something of its own. */
  set: (patch: Options) => void;
  /** Not while Home is arranged, and not in the gallery. */
  live: boolean;
  /** Its size, in columns and rows. */
  w: number;
  h: number;
  go: (m: ModuleId) => void;
  /** Opens what can be chosen for it. */
  edit: () => void;
  notify: (text: string, tone?: 'success' | 'error' | 'info') => void;
}
export type Icon = React.FC<{ className?: string; size?: number }>;

/** One line at the top: what it is, and at its right what can be done. */
export const Top: React.FC<{ icon: Icon; children: React.ReactNode; right?: React.ReactNode }> = ({ icon: I, children, right }) => (
  <header className="hx-top"><I size={14} /><span>{children}</span>{right}</header>
);
/** Nothing in it yet: what to do, in one tap. */
export const Blank: React.FC<{ icon: Icon; title: string; text: string; act?: string; onAct?: () => void }> = ({ icon: I, title, text, act, onAct }) => (
  <div className="hx-blank"><I size={26} /><strong>{title}</strong><small>{text}</small>{act && <button type="button" className="hx-pill" onClick={onAct}>{act}</button>}</div>
);

export const H12 = LANG === 'en-US';
export const two = (n: number): string => String(n).padStart(2, '0');
export const hourText = (h: number, m: number): string => (H12 ? `${h % 12 || 12}:${two(m)}` : `${two(h)}:${two(m)}`);
/** "08:55" as people here read it. */
export const clockText = (t: string): string => { const [h, m] = t.split(':').map(Number); return `${hourText(h, m)}${H12 ? (h < 12 ? ' AM' : ' PM') : ''}`; };

const shifts = new Map<string, { minute: number; ms: number }>();
const makers = new Map<string, Intl.DateTimeFormat>();
/** What to add to the time of the world to get the one of a place. Worked out once a minute for each place. */
export function shiftOf(zone: string | null | undefined, now: number): number {
  if (!zone) return -new Date(now).getTimezoneOffset() * 60_000;
  const minute = Math.floor(now / 60_000), had = shifts.get(zone);
  if (had?.minute === minute) return had.ms;
  let ms = 0;
  try {
    let f = makers.get(zone);
    if (!f) makers.set(zone, (f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' })));
    const p = Object.fromEntries(f.formatToParts(now).map((x) => [x.type, Number(x.value)]));
    ms = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(now / 1000) * 1000;
  } catch {
    /* a place this computer does not know: the time of the world */
  }
  shifts.set(zone, { minute, ms });
  return ms;
}
export const cityOf = (zone: string): string => (zone.split('/').pop() ?? zone).replace(/_/g, ' ');

/** Runs `write` with the elements of the box, once a second while it can be seen; the first time before they are drawn, so that a clock never
 *  begins empty (and with many of them the browser kept the size of the digits it had measured before, for up to three seconds). */
export function useTick(write: (box: HTMLElement, now: number) => void, again: unknown[]): React.RefObject<HTMLDivElement | null> {
  const box = useRef<HTMLDivElement>(null), w = useRef(write);
  w.current = write;
  useLayoutEffect(() => everySecond((now) => { if (box.current) w.current(box.current, now); }), again);
  return box;
}
/** Writes only what is another text than before. */
export const put = (box: Element, what: string, text: string): void => {
  const el = box.querySelector(`[data-k="${what}"]`);
  if (el && el.textContent !== text) el.textContent = text;
};
export const words = (v: unknown): string => (typeof v === 'string' ? v : '');
export const list = <T,>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
