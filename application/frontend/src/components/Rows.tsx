import React, { useEffect, useId, useState } from 'react';
import { ChevronsUpDown, Folder, Minus, Plus } from 'lucide-react';
import { nexusRpc } from '../api/client';

/** Rows in one rounded box, with a title above and a remark below. */
export const Group: React.FC<{ title?: string; note?: React.ReactNode; children: React.ReactNode; testId?: string; end?: React.ReactNode }> = ({ title, note, children, testId, end }) => (
  <section className="rw-group" data-testid={testId}>
    {(title || end) && (
      <header>
        {title && <h3>{title}</h3>}
        {end}
      </header>
    )}
    <div className="rw-box nexus-card-standard">{children}</div>
    {note && <p className="rw-note">{note}</p>}
  </section>
);

export const Row: React.FC<{ title: React.ReactNode; note?: React.ReactNode; children?: React.ReactNode; stack?: boolean; off?: boolean; icon?: React.ReactNode }> = ({ title, note, children, stack, off, icon }) => (
  <div className="rw-row" data-stack={stack || undefined} data-off={off || undefined}>
    {icon}
    <div className="rw-text">
      <strong>{title}</strong>
      {note && <small>{note}</small>}
    </div>
    {children && <div className="rw-end">{children}</div>}
  </div>
);

/** The whole row is the target, the knob shows the state. */
export const SwitchRow: React.FC<{ title: string; note?: React.ReactNode; on: boolean; onChange: (on: boolean) => void; testId?: string; off?: boolean }> = ({ title, note, on, onChange, testId, off }) => {
  const id = useId();
  return (
    <label className="rw-row rw-tap" data-off={off || undefined} htmlFor={id}>
      <span className="rw-text">
        <strong>{title}</strong>
        {note && <small>{note}</small>}
      </span>
      <span className="rw-switch">
        <input id={id} type="checkbox" role="switch" checked={on} disabled={off} data-testid={testId} onChange={(e) => onChange(e.target.checked)} />
        <i aria-hidden="true" />
      </span>
    </label>
  );
};

export const Pick: React.FC<React.SelectHTMLAttributes<HTMLSelectElement> & { testId?: string }> = ({ testId, className = '', children, ...rest }) => (
  <span className={`rw-pick ${className}`}>
    <select data-testid={testId} {...rest}>{children}</select>
    <ChevronsUpDown size={14} aria-hidden="true" />
  </span>
);

/** A number with its own limits: it cannot be left at a value the engine refuses. */
export const Stepper: React.FC<{ value: number; min: number; max: number; step?: number; unit?: string; label: string; onChange: (v: number) => void; testId?: string }> = ({ value, min, max, step = 1, unit, label, onChange, testId }) => {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const set = (v: number) => {
    const ok = Number.isFinite(v) ? Math.min(max, Math.max(min, Math.round(v))) : value;
    setText(String(ok));
    if (ok !== value) onChange(ok);
  };
  return (
    <span className="rw-step">
      <button type="button" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => set(value - step)}><Minus size={16} strokeWidth={2.25} /></button>
      <input
        inputMode="numeric"
        aria-label={label}
        data-testid={testId}
        value={text}
        style={{ width: `${Math.max(2, text.length) + 1}ch` }}
        onChange={(e) => setText(e.target.value.replace(/\D/g, ''))}
        onBlur={() => set(text === '' ? NaN : Number(text))}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
          if (e.key === 'ArrowUp') { e.preventDefault(); set(value + step); }
          if (e.key === 'ArrowDown') { e.preventDefault(); set(value - step); }
        }}
      />
      {unit && <em>{unit}</em>}
      <button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => set(value + step)}><Plus size={16} strokeWidth={2.25} /></button>
    </span>
  );
};

let pickerAsked: Promise<boolean> | null = null;
export const canPick = () => {
  pickerAsked ??= nexusRpc<{ can_pick_folder?: boolean }>('window_info').then((r) => Boolean(r.can_pick_folder)).catch(() => false);
  return pickerAsked;
};

/** A folder: typed, or chosen in the window of the system where there is one. */
export const FolderRow: React.FC<{ title: string; note?: string; value: string; onChange: (path: string) => void; onError: (m: string) => void; testId?: string }> = ({ title, note, value, onChange, onError, testId }) => {
  const [text, setText] = useState(value);
  const [picks, setPicks] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => setText(value), [value]);
  useEffect(() => { let on = true; canPick().then((y) => { if (on) setPicks(y); }); return () => { on = false; }; }, []);
  const keep = () => {
    const t = text.trim();
    if (t && t !== value) onChange(t);
    else setText(value);
  };
  const choose = async () => {
    setBusy(true);
    try {
      const r = await nexusRpc<{ path: string | null }>('window_pick_folder', { title, start: value });
      if (r.path) onChange(r.path);
    } catch (e) {
      onError(e instanceof Error ? e.message : 'The folder window did not open. Type the folder instead.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rw-row" data-stack="true">
      <div className="rw-text"><strong>{title}</strong>{note && <small>{note}</small>}</div>
      <div className="rw-path">
        <input type="text" spellCheck={false} aria-label={title} data-testid={testId} value={text} onChange={(e) => setText(e.target.value)} onBlur={keep} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setText(value); }} />
        {picks && <button type="button" className="rw-btn" disabled={busy} onClick={choose}><Folder size={15} /> Choose</button>}
      </div>
    </div>
  );
};
