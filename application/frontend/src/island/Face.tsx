import React, { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import type { Action, Message } from './engine';
import { kindOf, TONE_ICON } from './kinds';

const safe = (src: string | null | undefined): string | null => (src && (/^(https?:|blob:|data:image\/)/i.test(src) || /^\.?\/(?!\/)/.test(src)) ? src : null);

/** A picture only once it is complete; until then, or if it never comes, the icon. */
export const Thumb: React.FC<{ m: Message; size: number }> = ({ m, size }) => {
  const src = safe(m.image);
  const [ready, setReady] = useState<string | null>(null);
  useEffect(() => {
    if (!src) return undefined;
    let here = true;
    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.decoding = 'async';
    img.src = src;
    img.decode().then(() => { if (here && img.naturalWidth > 1) setReady(src); }, () => undefined);
    return () => { here = false; };
  }, [src]);
  const k = kindOf(m.kind);
  const Icon = (!m.live && TONE_ICON[m.tone]) || k.icon;
  const tint = !m.live && m.tone === 'good' ? ['#4fd97f', '#15923f'] : !m.live && m.tone === 'bad' ? ['#ff7a70', '#d32f2f'] : k.tint;
  return (
    <span className="is-thumb" style={{ width: size, height: size, borderRadius: size * 0.27, backgroundImage: `linear-gradient(180deg, ${tint[0]}, ${tint[1]})` }}>
      <Icon size={Math.round(size * 0.56)} strokeWidth={2.2} data-draw={!m.live || undefined} />
      {ready && ready === src && <img src={src} alt="" draggable={false} referrerPolicy="no-referrer" onError={() => setReady(null)} />}
    </span>
  );
};

/** Seconds left, changed exactly when the second changes. */
export function useLeft(until: number | undefined): number | null {
  const [, again] = useState(0);
  const ms = until === undefined ? null : Math.max(0, until - Date.now());
  useEffect(() => {
    if (until === undefined) return undefined;
    let t = 0;
    const next = () => {
      const left = until - Date.now();
      if (left <= 0) return again((n) => n + 1);
      t = window.setTimeout(() => { again((n) => n + 1); next(); }, (left % 1000) + 12);
    };
    next();
    return () => window.clearTimeout(t);
  }, [until]);
  return ms === null ? null : Math.ceil(ms / 1000);
}
/** True in the last minute of something longer: it is worth looking at now. */
export function useLastMinute(until: number | undefined, span: number | undefined): boolean {
  const [, again] = useState(0);
  const left = until === undefined || (span ?? 0) <= 90_000 ? Infinity : until - Date.now();
  useEffect(() => {
    if (left === Infinity || left <= 60_000) return undefined;
    const t = window.setTimeout(() => again((n) => n + 1), Math.min(2 ** 31 - 1, left - 60_000 + 20));
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [until, span]);
  return left > 0 && left <= 60_000;
}
const clock = (s: number) => s >= 3600 ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** Digits that roll into the next one; what is not a digit stands still. */
const Roll: React.FC<{ text: string }> = ({ text }) => <span className="nx-roll">{[...text].map((c, i) => (/\d/.test(c) ? <i key={text.length - i} className="nx-digit" style={{ '--d': c } as React.CSSProperties}>{c}</i> : c))}</span>;

/** How far it is, 0 to 1; null when nobody can say. */
export function useShare(m: Message | null): number | null {
  const left = useLeft(m?.until);
  if (!m) return null;
  return left !== null ? Math.min(1, (left * 1000) / (left <= 60 ? 60_000 : m.span ?? 60_000)) : typeof m.progress === 'number' ? m.progress / 100 : null;
}

/** A ring that fills up (or runs empty, for a countdown). */
export const Ring: React.FC<{ m: Message; size: number }> = ({ m, size }) => {
  const left = useLeft(m.until);
  const span = m.span ?? 60_000;
  const share = left !== null ? (left * 1000) / span : m.progress === null || m.progress === undefined ? null : m.progress / 100;
  const k = kindOf(m.kind);
  return (
    <span className="is-ring" data-busy={share === null || undefined} style={{ width: size, height: size, color: k.tint[0] }}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="10" /><circle cx="12" cy="12" r="10" pathLength={1} style={{ strokeDashoffset: 1 - (share ?? 0.28) }} /></svg>
      <k.icon size={size * 0.48} strokeWidth={2.4} />
    </span>
  );
};

const useValue = (m: Message): string | null => {
  const left = useLeft(m.until);
  return left !== null ? clock(left) : m.progress !== undefined && m.progress !== null ? `${Math.round(m.progress)}%` : m.value ?? null;
};

/** One thing that goes on, as small as it gets. */
export const Small: React.FC<{ m: Message; room: number; tiny?: boolean }> = ({ m, room, tiny }) => {
  const value = useValue(m);
  return (
    <div className="is-small">
      {m.image && safe(m.image) ? <Thumb m={m} size={24} /> : <Ring m={m} size={24} />}
      {room > 190 && !tiny && <strong style={{ maxWidth: room - 108 }}>{m.title}</strong>}
      {value && <em><Roll text={value} /></em>}
    </div>
  );
};

/** The same, with room for what it is doing. */
export const Peek: React.FC<{ m: Message }> = ({ m }) => {
  const value = useValue(m);
  // The last minute has the whole bar.
  const share = useShare(m);
  return (
    <div className="is-peek is-small">
      <Thumb m={m} size={38} />
      <div><strong>{m.title}</strong><small>{m.text || m.value || 'Going on'}</small><i data-busy={share === null || undefined}><i style={{ transform: `scaleX(${share ?? 0.3})`, background: kindOf(m.kind).tint[0] }} /></i></div>
      {value && <em><Roll text={value} /></em>}
    </div>
  );
};

const Actions: React.FC<{ list: Action[]; done: () => void }> = ({ list, done }) => (
  <div className="is-actions">{list.map((a) => <button key={a.label} type="button" data-danger={a.danger} onClick={(e) => { e.stopPropagation(); a.run(); done(); }}>{a.label}</button>)}</div>
);

/** Something has happened. */
export const Alert: React.FC<{ m: Message; waiting: number; done: () => void }> = ({ m, waiting, done }) => {
  const value = useValue(m);
  return (
    <div className="is-alert" data-tone={m.tone} data-kind={m.kind === 'code' ? 'code' : undefined}>
      <Thumb m={m} size={42} />
      <div>
        <strong>{m.title}</strong>
        {m.text && <p>{m.text}</p>}
        {m.actions && <Actions list={m.actions} done={done} />}
      </div>
      {(value || waiting > 0) && <em>{value ?? `+${waiting > 999 ? '999' : waiting}`}</em>}
    </div>
  );
};

/** Everything that goes on, when the island is open. */
export const Open: React.FC<{ lives: readonly Message[]; close: () => void }> = ({ lives, close }) => (
  <ul className="is-open" data-testid="live-island-panel">
    {lives.slice(0, 5).map((m) => <Line key={m.id} m={m} close={close} />)}
    {lives.length > 5 && <li className="is-more">and {lives.length - 5} more</li>}
  </ul>
);

const Line: React.FC<{ m: Message; close: () => void }> = ({ m, close }) => {
  const left = useLeft(m.until);
  const value = useValue(m);
  // The last minute has the whole bar.
  const share = left !== null ? (left * 1000) / (left <= 60 ? 60_000 : m.span ?? 60_000) : typeof m.progress === 'number' ? m.progress / 100 : null;
  const stop = m.actions?.[0];
  return (
    <li>
      <button type="button" onClick={() => { m.open?.(); close(); }}>
        <Thumb m={m} size={46} />
        <span>
          <strong>{m.title}</strong>
          <small>{[m.text, m.progress !== undefined && m.progress !== null ? m.value : null].filter(Boolean).join(', ')}</small>
          <i data-busy={share === null || undefined}><i style={{ transform: `scaleX(${share ?? 0.3})`, background: kindOf(m.kind).tint[0] }} /></i>
        </span>
        {value && <em><Roll text={value} /></em>}
      </button>
      {stop && <button type="button" className="is-stop" aria-label={`${stop.label}: ${m.title}`} title={stop.label} onClick={stop.run}><X size={15} strokeWidth={2.6} /></button>}
    </li>
  );
};
