/** What can be chosen for each kind of widget. Everything is seen on the page as it is chosen. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ImagePlus, MapPin, Minus, Plus, Search, Sparkles, Trash2, X } from 'lucide-react';
import { getFileUrl, nexusRpc } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { PLAN, type FocusPlan } from '../../state/focus';
import { LANG } from '../../utils/lang';
import { dayText } from '../count/model';
import type { Item, Options } from './board';
import { comingOf } from './coming';
import type { FaceProps } from './faces/parts';
import { cityOf, list, words } from './faces/parts';
import { readTimetable, ZONES, type Timetable } from './faces/Time';
import type { Place } from './faces/Weather';
import { takePictures, type Kept } from './faces/Yours';
import { Choose, Row, Switch } from './Sheet';
import { useHomeStore, useShelf } from './store';
import { TOOLS } from './tools';
import { PICTURES } from '../../utils/upright';

export interface FormProps { w: Item; set: (patch: Options) => void; notify: FaceProps['notify'] }

/* ---------------------------------------------------------------- which countdown */

const Pick: React.FC<FormProps> = ({ w, set }) => {
  const { counts } = useShelf(), now = words(w.options.pick);
  return (
    <ul className="hw-pick" data-testid="widget-options">
      {[null, ...comingOf(counts)].map((c) => (
        <li key={c?.id ?? 'auto'}>
          <button type="button" aria-pressed={now === (c?.id ?? '')} data-testid={c ? 'widget-pick' : 'widget-pick-auto'} onClick={() => set({ pick: c?.id ?? '' })}>
            {c ? <span><strong>{c.title}</strong><small>{dayText(c)}</small></span> : <><Sparkles size={17} /><span><strong>The next one, by itself</strong><small>When one is over, the one after it takes its place</small></span></>}
            {now === (c?.id ?? '') && <Check size={17} />}
          </button>
        </li>
      ))}
    </ul>
  );
};

/* ---------------------------------------------------------------- a place on the clock */

const allZones = (): string[] => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return [...ZONES, 'Europe/Rome', 'Europe/Paris', 'America/Los_Angeles', 'Australia/Sydney'];
  }
};
const ZonePick: React.FC<{ onPick: (zone: string) => void; not?: string[]; place: string }> = ({ onPick, not = [], place }) => {
  const [q, setQ] = useState(''), zones = useMemo(allZones, []), t = q.trim().toLowerCase();
  const found = t.length > 1 ? zones.filter((z) => !not.includes(z) && z.replace(/_/g, ' ').toLowerCase().includes(t)).slice(0, 7) : [];
  return (
    <div className="hs-seek">
      <label className="nx-field"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder={place} aria-label={place} data-testid="widget-zone" onKeyDown={(e) => { if (e.key === 'Enter' && found[0]) { onPick(found[0]); setQ(''); } }} /></label>
      {found.length > 0 && <ul>{found.map((z) => <li key={z}><button type="button" onClick={() => { onPick(z); setQ(''); }}><strong>{cityOf(z)}</strong><small>{z.split('/')[0].replace(/_/g, ' ')}</small></button></li>)}</ul>}
      {t.length > 1 && !found.length && <p className="hs-none">No large city with this name. Try the capital.</p>}
    </div>
  );
};
const ClockForm: React.FC<FormProps> = ({ w, set }) => (
  <>
    <Row label="Look"><Choose label="Look" value={words(w.options.face) || 'digits'} test="clock-face" options={[{ id: 'digits', label: 'Digits' }, { id: 'dial', label: 'Hands' }]} onChange={(face) => set({ face })} /></Row>
    <Switch label="Seconds" on={w.options.seconds !== false} onChange={(seconds) => set({ seconds })} test="clock-seconds" />
    <Row label="Where" wide>{words(w.options.zone) ? <button type="button" className="hs-tag" onClick={() => set({ zone: '' })}>{cityOf(words(w.options.zone))} <X size={13} /></button> : <em>Here</em>}</Row>
    <ZonePick place="Another city" onPick={(zone) => set({ zone })} />
  </>
);
const WorldForm: React.FC<FormProps> = ({ w, set }) => {
  const zones = list<string>(w.options.zones).length ? list<string>(w.options.zones) : ZONES;
  return (
    <>
      <div className="hs-tags">{zones.map((z) => <button key={z} type="button" className="hs-tag" disabled={zones.length < 2} onClick={() => set({ zones: zones.filter((v) => v !== z) })} aria-label={`Remove ${cityOf(z)}`}>{cityOf(z)} {zones.length > 1 && <X size={13} />}</button>)}</div>
      {zones.length < 8 && <ZonePick place="Add a city" not={zones} onPick={(z) => set({ zones: [...zones, z] })} />}
    </>
  );
};

/* ---------------------------------------------------------------- the city of the weather */

const WeatherForm: React.FC<FormProps> = ({ w, set }) => {
  const [q, setQ] = useState(''), [found, setFound] = useState<Place[] | null>(null), [error, setError] = useState(''), now = w.options.place as Place | undefined;
  useEffect(() => {
    const name = q.trim();
    setError('');
    if (name.length < 2) return setFound(null);
    let here = true;
    const t = window.setTimeout(() => nexusRpc<{ places: Place[] }>('weather_find', { name, language: navigator.language }).then((r) => here && setFound(r.places), (e: unknown) => here && (setFound(null), setError(e instanceof Error ? e.message : 'The search did not work.'))), 320);
    return () => { here = false; window.clearTimeout(t); };
  }, [q]);
  return (
    <>
      <Row label="City" wide>{now ? <button type="button" className="hs-tag" onClick={() => set({ place: null })}><MapPin size={13} /> {now.name} <X size={13} /></button> : <em>Not chosen yet</em>}</Row>
      <div className="hs-seek">
        <label className="nx-field"><Search size={15} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Name of the city" aria-label="Name of the city" data-testid="weather-city" /></label>
        {found && found.length > 0 && <ul>{found.map((p) => <li key={`${p.lat},${p.lon}`}><button type="button" data-testid="weather-place" onClick={() => { set({ place: p }); setQ(''); setFound(null); }}><strong>{p.name}</strong><small>{[p.region, p.country].filter(Boolean).join(', ')}</small></button></li>)}</ul>}
        {found && !found.length && <p className="hs-none">No city with this name.</p>}
        {error && <p className="hs-none" role="alert">{error}</p>}
      </div>
      <p className="hs-hint">Weather by Open-Meteo.com (CC BY 4.0). It is given the coordinates of this city and nothing else.</p>
    </>
  );
};

/* ---------------------------------------------------------------- numbers */

const Number_: React.FC<{ label: string; value: number; min: number; max: number; step?: number; unit?: string; onChange: (v: number) => void; test?: string }> = ({ label, value, min, max, step = 1, unit = '', onChange, test }) => (
  <Row label={label}><div className="hs-num" role="group" aria-label={label}><button type="button" aria-label={`Less: ${label}`} disabled={value <= min} onClick={() => onChange(Math.max(min, value - step))}><Minus size={16} strokeWidth={2.25} /></button><b data-testid={test}>{value}{unit}</b><button type="button" aria-label={`More: ${label}`} disabled={value >= max} onClick={() => onChange(Math.min(max, value + step))}><Plus size={16} strokeWidth={2.25} /></button></div></Row>
);
export { Number_ as Stepper };
const FocusForm: React.FC<FormProps> = ({ w, set }) => {
  const p = { ...PLAN, ...(w.options.plan as FocusPlan | undefined) }, to = (patch: Partial<FocusPlan>) => set({ plan: { ...p, ...patch } });
  return (
    <>
      <Number_ label="Work" value={p.work} min={5} max={90} step={5} unit=" min" onChange={(work) => to({ work })} test="focus-work" />
      <Number_ label="Break" value={p.rest} min={1} max={30} unit=" min" onChange={(rest) => to({ rest })} />
      <Number_ label="Long break" value={p.long} min={5} max={60} step={5} unit=" min" onChange={(long) => to({ long })} />
      <Number_ label="Rounds" value={p.rounds} min={1} max={8} onChange={(rounds) => to({ rounds })} />
    </>
  );
};

/* ---------------------------------------------------------------- the timetable */

const HOURS: [string, string][] = Array.from({ length: 6 }, (_, i) => [`${String(8 + i).padStart(2, '0')}:00`, `${String(9 + i).padStart(2, '0')}:00`]);
const plus = (t: string, m: number): string => { const [h, n] = t.split(':').map(Number), v = Math.min(23 * 60 + 59, h * 60 + n + m); return `${String(Math.floor(v / 60)).padStart(2, '0')}:${String(v % 60).padStart(2, '0')}`; };
const TimetableForm: React.FC<FormProps> = ({ w, set }) => {
  const [open, setOpen] = useState(false), kept = readTimetable(w.options), [t, setT] = useState<Timetable>(kept);
  useEffect(() => { if (!kept.rows.some((r) => r.some((c) => c.trim()))) setOpen(true); }, []);
  const begin = () => { setT(kept.hours.length ? kept : { hours: HOURS, rows: HOURS.map(() => Array(6).fill('') as string[]), days: 5 }); setOpen(true); };
  useEffect(() => { if (open && !t.hours.length) begin(); }, [open]);
  const cell = (r: number, d: number, v: string) => setT({ ...t, rows: t.hours.map((_, i) => { const row = Array.from({ length: 6 }, (_x, k) => t.rows[i]?.[k] ?? ''); if (i === r) row[d] = v.slice(0, 40); return row; }) });
  /** A table copied from a spreadsheet, a page or a message goes in as a table. */
  const paste = (e: React.ClipboardEvent, r: number, d: number) => {
    const text = e.clipboardData.getData('text/plain');
    if (!/\t|\n/.test(text.trim())) return;
    e.preventDefault();
    const lines = text.replace(/\r/g, '').replace(/\n+$/, '').split('\n').map((l) => l.split('\t')), hours = [...t.hours];
    while (hours.length < Math.min(14, r + lines.length)) hours.push([hours[hours.length - 1]?.[1] ?? '08:00', plus(hours[hours.length - 1]?.[1] ?? '08:00', 60)]);
    const rows = hours.map((_, i) => Array.from({ length: 6 }, (_x, k) => (lines[i - r]?.[k - d] !== undefined && i >= r && k >= d ? lines[i - r][k - d].trim().slice(0, 40) : t.rows[i]?.[k] ?? '')));
    setT({ hours, rows, days: rows.some((x) => x[5]) ? 6 : t.days });
  };
  const names = [...new Set(t.rows.flat().map((v) => v.trim()).filter(Boolean))].sort(), day = (i: number) => new Date(2026, 1, 2 + i).toLocaleDateString(LANG, { weekday: 'long' });
  const save = () => { set({ hours: t.hours, rows: t.rows, days: t.days }); setOpen(false); };
  return (
    <>
      <GlassButton variant="secondary" size="sm" onClick={begin} testId="timetable-open">{kept.hours.length ? 'Change the timetable' : 'Write the timetable'}</GlassButton>
      <GlassModal open={open} title="Timetable" subtitle="Write the subjects. A table copied from a spreadsheet can be pasted into the first cell." onClose={() => setOpen(false)} maxWidth="max-w-5xl" testId="timetable">
        <div className="hs-table">
          <table>
            <thead><tr><th scope="col">Hours</th>{Array.from({ length: t.days }, (_, i) => <th key={i} scope="col">{day(i)}</th>)}<th aria-label="Remove" /></tr></thead>
            <tbody>
              {t.hours.map(([a, b], r) => (
                <tr key={r}>
                  <td><input type="time" value={a} aria-label={`Hour ${r + 1} begins`} onChange={(e) => setT({ ...t, hours: t.hours.map((h, i) => (i === r ? [e.target.value || a, h[1]] : h)) })} /><input type="time" value={b} aria-label={`Hour ${r + 1} ends`} onChange={(e) => setT({ ...t, hours: t.hours.map((h, i) => (i === r ? [h[0], e.target.value || b] : h)) })} /></td>
                  {Array.from({ length: t.days }, (_, d) => <td key={d}><input type="text" list="hs-names" value={t.rows[r]?.[d] ?? ''} aria-label={`${day(d)}, hour ${r + 1}`} data-testid={`timetable-${r}-${d}`} onChange={(e) => cell(r, d, e.target.value)} onPaste={(e) => paste(e, r, d)} /></td>)}
                  <td><button type="button" className="nx-icon-btn" aria-label={`Remove hour ${r + 1}`} onClick={() => setT({ ...t, hours: t.hours.filter((_, i) => i !== r), rows: t.rows.filter((_, i) => i !== r) })}><Trash2 size={15} /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <datalist id="hs-names">{names.map((n) => <option key={n} value={n} />)}</datalist>
        </div>
        <footer className="hs-table-do">
          <GlassButton variant="ghost" size="sm" disabled={t.hours.length > 13} onClick={() => { const last = t.hours[t.hours.length - 1]?.[1] ?? '08:00'; setT({ ...t, hours: [...t.hours, [last, plus(last, 60)]], rows: [...t.rows, Array(6).fill('') as string[]] }); }}><Plus className="w-4 h-4" /> Another hour</GlassButton>
          <Switch label="Saturday too" on={t.days === 6} onChange={(on) => setT({ ...t, days: on ? 6 : 5 })} />
          <span />
          <GlassButton variant="primary" onClick={save} testId="timetable-save">Keep it</GlassButton>
        </footer>
      </GlassModal>
    </>
  );
};

/* ---------------------------------------------------------------- pictures, tools, words */

const PhotoForm: React.FC<FormProps> = ({ w, set, notify }) => {
  const all = list<Kept>(w.options.pictures), dir = useHomeStore((s) => s.dir), input = useRef<HTMLInputElement>(null), [busy, setBusy] = useState(false);
  return (
    <>
      <div className="hs-pics">
        {all.map((p) => <button key={p.name} type="button" aria-label="Remove this picture" title="Remove" onClick={() => set({ pictures: all.filter((v) => v.name !== p.name) })}><img src={getFileUrl(`${dir}/${p.soft}`, true)} alt="" /><X size={14} /></button>)}
        <button type="button" className="hs-plus" disabled={busy || all.length >= 24} aria-label="Add pictures" onClick={() => input.current?.click()}><ImagePlus size={18} /></button>
      </div>
      <input ref={input} type="file" accept={PICTURES} multiple hidden onChange={(e) => { const f = [...(e.target.files ?? [])].slice(0, 24 - all.length); e.target.value = ''; setBusy(true); void takePictures(f, notify).then((k) => k.length && set({ pictures: [...all, ...k] })).finally(() => setBusy(false)); }} />
      {all.length > 1 && <Row label="A new one every" wide><Choose label="A new one every" value={Number(w.options.every) || 10} options={[{ id: 1, label: '1 min' }, { id: 10, label: '10 min' }, { id: 60, label: '1 h' }]} onChange={(every) => set({ every })} /></Row>}
    </>
  );
};
const ToolsForm: React.FC<FormProps> = ({ w, set }) => {
  const now = list<string>(w.options.tools).length ? list<string>(w.options.tools) : ['media', 'converter', 'ai', 'images-pdf'];
  return <div className="hs-tools">{TOOLS.map((t) => { const on = now.includes(t.id), I = t.icon; return <button key={t.id} type="button" aria-pressed={on} data-tool={t.id} data-testid={`pick-tool-${t.id}`} onClick={() => { const next = on ? now.filter((v) => v !== t.id) : [...now, t.id]; if (next.length) set({ tools: next }); }}><i className="nx-tile"><I /></i><span>{t.label}</span></button>; })}</div>;
};
const TitleForm: React.FC<FormProps> = ({ w, set }) => <Row label="Name" wide><input className="hs-text" value={words(w.options.title)} maxLength={40} placeholder={w.kind === 'note' ? 'Note' : 'To do'} aria-label="Name" data-testid="widget-title" onChange={(e) => set({ title: e.target.value })} /></Row>;

export const FORMS: Record<string, React.FC<FormProps>> = {
  next: Pick,
  ring: Pick,
  clock: ClockForm,
  world: WorldForm,
  weather: WeatherForm,
  focus: FocusForm,
  timetable: TimetableForm,
  photo: PhotoForm,
  tools: ToolsForm,
  note: TitleForm,
  todo: TitleForm,
  progress: ({ w, set }) => <Row label="Shows" wide><Choose label="Shows" value={words(w.options.what)} options={[{ id: '', label: 'All' }, { id: 'day', label: 'Day' }, { id: 'week', label: 'Week' }, { id: 'month', label: 'Month' }, { id: 'year', label: 'Year' }]} onChange={(what) => set({ what })} /></Row>,
  metric: ({ w, set }) => <Row label="Shows" wide><Choose label="Shows" value={words(w.options.part) || 'cpu'} test="metric" options={[{ id: 'cpu', label: 'Processor' }, { id: 'gpu', label: 'Graphics' }, { id: 'ram', label: 'Memory' }, { id: 'disk', label: 'Storage' }]} onChange={(part) => set({ part })} /></Row>,
  processes: ({ w, set }) => <Row label="Sorted by" wide><Choose label="Sorted by" value={words(w.options.by) || 'cpu'} options={[{ id: 'cpu', label: 'Work' }, { id: 'memory', label: 'Memory' }]} onChange={(by) => set({ by })} /></Row>,
};
