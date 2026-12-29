/** Widgets about time: a clock, the clocks of other places, the month, how much is gone of the year, the study timer, the timetable. */
import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Clock3, Coffee, Hourglass, Pause, Play, RotateCcw, School, SkipForward, Target } from 'lucide-react';
import { roll } from '../../../components/motionKit';
import { again as reset, pause, plan, PLAN, skip, start, useFocus, type FocusPlan } from '../../../state/focus';
import { LANG } from '../../../utils/lang';
import { useShelf } from '../store';
import { Blank, cityOf, clockText, H12, hourText, list, put, shiftOf, Top, two, useTick, words, type FaceProps } from './parts';

const DAY = 86_400_000;

/* ---------------------------------------------------------------- a clock */

/** The hands stand where they are and take one step at a time: nothing moves in between. */
export const Dial: React.FC<{ zone?: string | null; seconds?: boolean; marks?: boolean }> = ({ zone, seconds, marks }) => {
  const box = useTick((el, now) => {
    const t = Math.floor((now + shiftOf(zone, now)) / 1000), h = Math.floor(t / 3600) % 24;
    // The whole count, not the one of the day: past twelve a hand goes on, it does not turn back.
    const at = { h: (t / 43_200) * 360, m: Math.floor(t / 60) * 6, s: t * 6 };
    for (const k of ['h', 'm', 's'] as const) {
      const hand = el.querySelector<HTMLElement>(`[data-hand="${k}"]`), to = `${(k === 'h' ? Math.floor(at.h * 2) / 2 : at[k]).toFixed(1)}deg`;
      if (hand && hand.style.rotate !== to) hand.style.rotate = to;
    }
    const night = String(h < 6 || h >= 19);
    if (el.dataset.night !== night) el.dataset.night = night;
  }, [zone]);
  return (
    <div className="hx-dial" ref={box} aria-hidden="true">
      <svg viewBox="0 0 100 100">
        {Array.from({ length: marks ? 60 : 12 }, (_, i) => { const big = !marks || i % 5 === 0; return <line key={i} x1="50" x2="50" y1="4" y2={big ? 11 : 7} data-big={big || undefined} transform={`rotate(${i * (marks ? 6 : 30)} 50 50)`} />; })}
        {marks && [12, 3, 6, 9].map((n) => { const a = (n / 12) * 2 * Math.PI; return <text key={n} x={50 + Math.sin(a) * 31} y={50 - Math.cos(a) * 31}>{n}</text>; })}
      </svg>
      <i data-hand="h" /><i data-hand="m" />{seconds && <i data-hand="s" />}<b />
    </div>
  );
};
export const ClockFace: React.FC<FaceProps> = ({ options, w, h }) => {
  const zone = words(options.zone) || null, face = words(options.face) || 'digits', seconds = options.seconds !== false, low = h < 7;
  const box = useTick((el, now) => {
    const d = new Date(now + shiftOf(zone, now)), hh = el.querySelector<HTMLElement>('[data-k="hm"]'), ss = el.querySelector<HTMLElement>('[data-k="s"]');
    if (hh) roll(hh, hourText(d.getUTCHours(), d.getUTCMinutes()));
    // From ten to one there is a figure more, and AM or PM beside it.
    const long = String(H12 && (d.getUTCHours() + 2) % 12 < 3);
    if (el.dataset.long !== long) el.dataset.long = long;
    if (ss) roll(ss, two(d.getUTCSeconds()));
    put(el, 'ap', H12 ? (d.getUTCHours() < 12 ? 'AM' : 'PM') : '');
    put(el, 'day', d.toLocaleDateString(LANG, { timeZone: 'UTC', weekday: 'long' }));
    put(el, 'both', d.toLocaleDateString(LANG, { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }));
    put(el, 'date', d.toLocaleDateString(LANG, { timeZone: 'UTC', day: 'numeric', month: w > 2 ? 'long' : 'short' }));
  }, [zone, face, w, low]);
  if (face === 'dial') {
    return (
      <div className="hx hx-clock" data-face="dial" ref={box}>
        <Dial zone={zone} seconds={seconds} marks />
        <p><strong data-k="day" /><span data-k="date" />{zone && <small>{cityOf(zone)}</small>}</p>
      </div>
    );
  }
  return (
    <div className="hx hx-clock" data-face="digits" ref={box}>
      {/* In a small one there is room for the day or for the place: which place it is, one has to know. */}
      <Top icon={Clock3}>{zone && w < 3 ? cityOf(zone) : <><span data-k={low ? 'both' : 'day'} />{zone ? `, ${cityOf(zone)}` : ''}</>}</Top>
      <div className="hx-digits"><b data-k="hm" className="nx-roll" />{seconds && <small data-k="s" className="nx-roll" />}<em data-k="ap" /></div>
      {!low && <span className="hx-note" data-k="date" />}
    </div>
  );
};

/* ---------------------------------------------------------------- other places */

export const ZONES = ['Europe/London', 'America/New_York', 'Asia/Kolkata', 'Asia/Tokyo'];
export const WorldFace: React.FC<FaceProps> = ({ options }) => {
  const zones = list<string>(options.zones).length ? list<string>(options.zones) : ZONES;
  const box = useTick((el, now) => {
    const here = shiftOf(null, now), day = Math.floor((now + here) / DAY);
    el.querySelectorAll<HTMLElement>('[data-zone]').forEach((row) => {
      const s = shiftOf(row.dataset.zone, now), d = new Date(now + s), far = (s - here) / 3_600_000, at = Math.floor((now + s) / DAY) - day;
      put(row, 'time', hourText(d.getUTCHours(), d.getUTCMinutes()));
      put(row, 'day', at ? (at > 0 ? 'Tomorrow' : 'Yesterday') : '');
      put(row, 'far', `${far === 0 ? 'same time' : `${far > 0 ? '+' : '−'}${Math.floor(Math.abs(far))}${far % 1 ? `:${two(Math.round((Math.abs(far) % 1) * 60))}` : ''} h`}`);
    });
  }, [zones.join()]);
  return (
    <div className="hx hx-world" ref={box}>
      <ul style={{ '--n': zones.length, '--half': Math.ceil(zones.length / 2) } as React.CSSProperties}>
        {zones.map((z) => (
          <li key={z} data-zone={z}><Dial zone={z} /><span><strong>{cityOf(z)}</strong><small><em data-k="day" /><em data-k="far" /></small></span><b data-k="time" /></li>
        ))}
      </ul>
    </div>
  );
};

/* ---------------------------------------------------------------- the month */

const iso = (y: number, m: number, d: number): string => `${y}-${two(m + 1)}-${two(d)}`;
export const MonthFace: React.FC<FaceProps> = ({ live, go }) => {
  const { counts } = useShelf(), [off, setOff] = useState(0), [day, setDay] = useState(() => new Date().toLocaleDateString('sv-SE'));
  useTickDay(setDay);
  const [y0, m0] = day.split('-').map(Number), first = new Date(y0, m0 - 1 + off, 1), y = first.getFullYear(), m = first.getMonth();
  const begins = LANG === 'en-US' ? 0 : 1, lead = (first.getDay() - begins + 7) % 7, days = new Date(y, m + 1, 0).getDate();
  const on = useMemo(() => {
    const by = new Map<string, { title: string; category: string }[]>();
    for (const c of counts) by.set(c.target_date, [...(by.get(c.target_date) ?? []), c]);
    return by;
  }, [counts]);
  const next = [...on.keys()].filter((k) => k >= day && k.startsWith(iso(y, m, 1).slice(0, 7))).sort()[0], names = next ? on.get(next)! : [];
  return (
    <div className="hx hx-month">
      <header className="hx-top"><CalendarDays size={14} /><span>{first.toLocaleDateString(LANG, { month: 'long', year: off ? 'numeric' : undefined })}</span>
        <button type="button" aria-label="Month before" onClick={() => setOff(off - 1)}><ChevronLeft size={16} /></button>
        <button type="button" aria-label="Month after" onClick={() => setOff(off + 1)}><ChevronRight size={16} /></button>
      </header>
      <div className="hx-days" role="grid" aria-label={first.toLocaleDateString(LANG, { month: 'long', year: 'numeric' })}>
        {Array.from({ length: 7 }, (_, i) => { const d = new Date(2026, 1, 1 + ((i + begins) % 7)); return <small key={i} data-rest={d.getDay() === 0 || undefined}>{d.toLocaleDateString(LANG, { weekday: 'narrow' })}</small>; })}
        {Array.from({ length: lead }, (_, i) => <i key={`e${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const k = iso(y, m, i + 1), has = on.get(k);
          return has
            ? <button key={k} type="button" data-now={k === day || undefined} data-cat={has[0].category} title={has.map((c) => c.title).join(', ')} onClick={() => live && go('count')}>{i + 1}</button>
            : <span key={k} data-now={k === day || undefined} data-rest={new Date(y, m, i + 1).getDay() === 0 || undefined}>{i + 1}</span>;
        })}
      </div>
      <p className="hx-note">{next ? `${Number(next.slice(8))} ${first.toLocaleDateString(LANG, { month: 'short' })}: ${names.map((c) => c.title).join(', ')}` : off ? '' : 'Nothing else this month'}</p>
    </div>
  );
};
/** Tells when another day begins. */
function useTickDay(tell: (day: string) => void): void {
  useEffect(() => {
    let t = 0;
    const look = () => {
      const now = new Date();
      tell(now.toLocaleDateString('sv-SE'));
      t = window.setTimeout(look, Math.min(3_600_000, new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - now.getTime() + 400));
    };
    look();
    document.addEventListener('visibilitychange', look);
    return () => {
      window.clearTimeout(t);
      document.removeEventListener('visibilitychange', look);
    };
  }, [tell]);
}

/* ---------------------------------------------------------------- how much is gone */

const SPANS = [['day', 'Today', 'Today'], ['week', 'This week', 'Week'], ['month', 'This month', 'Month'], ['year', 'This year', 'Year']] as const;
export const ProgressFace: React.FC<FaceProps> = ({ options, w }) => {
  const one = words(options.what), shown = SPANS.filter(([k]) => !one || one === k);
  const box = useTick((el, now) => {
    const d = new Date(now), y = d.getFullYear(), m = d.getMonth(), day = d.getDate(), week = day - ((d.getDay() + (LANG === 'en-US' ? 0 : 6)) % 7);
    const at: Record<string, [Date, Date]> = { day: [new Date(y, m, day), new Date(y, m, day + 1)], week: [new Date(y, m, week), new Date(y, m, week + 7)], month: [new Date(y, m, 1), new Date(y, m + 1, 1)], year: [new Date(y, 0, 1), new Date(y + 1, 0, 1)] };
    el.querySelectorAll<HTMLElement>('[data-span]').forEach((row) => {
      const [a, b] = at[row.dataset.span!], share = (now - +a) / (+b - +a), text = `${Math.floor(share * 100)}%`;
      if (row.dataset.is === text) return;
      row.dataset.is = text;
      row.style.setProperty('--p', share.toFixed(3));
      put(row, 'v', text);
      const left = +b - now, days = Math.floor(left / DAY);
      put(row, 'l', days ? `${days} ${days === 1 ? 'day' : 'days'} left` : `${Math.max(1, Math.round(left / 3_600_000))} h left`);
    });
  }, [one]);
  return (
    <div className="hx hx-gone" ref={box}>
      <Top icon={Hourglass}>Gone so far</Top>
      <ul className="hx-fit">{shown.map(([k, label, short]) => <li key={k} data-span={k}><span><strong>{w < 3 ? short : label}</strong><small data-k="l" /></span><b data-k="v" /><i><em /></i></li>)}</ul>
    </div>
  );
};

/* ---------------------------------------------------------------- the study timer */

export const FocusFace: React.FC<FaceProps> = ({ options }) => {
  const f = useFocus(), given = options.plan as FocusPlan | undefined, key = JSON.stringify(given ?? null);
  useEffect(() => { if (given) plan({ ...PLAN, ...given }); }, [key]);
  const box = useTick((el, now) => {
    const left = f.until ? Math.max(0, f.until - now) : f.left, s = Math.ceil(left / 1000), t = el.querySelector<HTMLElement>('[data-k="t"]'), arc = el.querySelector<SVGElement>('[data-arc]');
    if (t) roll(t, `${Math.floor(s / 60)}:${two(s % 60)}`);
    arc?.style.setProperty('stroke-dashoffset', String(1 - left / f.span));
  }, [f]);
  const on = f.until !== null;
  return (
    <div className="hx hx-focus" ref={box} data-phase={f.phase} data-on={on || undefined}>
      <button type="button" className="hx-ring" aria-label={on ? 'Pause' : 'Start'} title={on ? 'Pause' : 'Start'} onClick={() => (on ? pause() : start())}>
        <svg viewBox="0 0 100 100" aria-hidden="true"><circle cx="50" cy="50" r="44" /><circle data-arc cx="50" cy="50" r="44" pathLength={1} /></svg>
        <span><b data-k="t" className="nx-roll" /><small>{f.phase === 'work' ? <><Target size={12} /> Focus</> : <><Coffee size={12} /> Break</>}</small></span>
      </button>
      <div className="hx-focus-side">
        <strong>{f.phase === 'work' ? `Round ${f.round} of ${f.plan.rounds}` : 'Break'}</strong>
        <small>{f.done ? `${f.done} min of work today` : 'Nothing done yet today'}</small>
        <p>
          <button type="button" className="hx-pill" data-main onClick={() => (on ? pause() : start())}>{on ? <Pause size={15} /> : <Play size={15} />}{on ? 'Pause' : 'Start'}</button>
          <button type="button" className="hx-round" aria-label="Skip" title="Skip" onClick={skip}><SkipForward size={16} /></button>
          <button type="button" className="hx-round" aria-label="Begin again" title="Begin again" onClick={reset}><RotateCcw size={15} /></button>
        </p>
      </div>
    </div>
  );
};

/* ---------------------------------------------------------------- the timetable */

export interface Timetable { hours: [string, string][]; rows: string[][]; days: number }
export const readTimetable = (o: Record<string, unknown>): Timetable => {
  const hours = list<[string, string]>(o.hours).filter((h) => Array.isArray(h) && h.length === 2), rows = list<string[]>(o.rows).map((r) => list<string>(r).map(words));
  return { hours, rows, days: Number(o.days) === 6 ? 6 : 5 };
};
const span = (m: number): string => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const min = (t: string): number => { const [h, m] = t.split(':').map(Number); return h * 60 + (m || 0); };
/** Its colour comes from its name: the same subject is the same colour everywhere. */
export const hue = (name: string): number => { let h = 0; for (const c of name.toLowerCase().trim()) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };
interface Lesson { name: string; from: number; to: number; text: string }
/** The lessons of a day, the same subject twice in a row as one. */
export function lessonsOf(t: Timetable, day: number): Lesson[] {
  const out: Lesson[] = [];
  t.hours.forEach(([a, b], i) => {
    const name = (t.rows[i]?.[day] ?? '').trim(), last = out[out.length - 1];
    if (!name) return;
    if (last && last.name.toLowerCase() === name.toLowerCase() && min(a) - last.to <= 15) Object.assign(last, { to: min(b), text: `${last.text.split(' – ')[0]} – ${clockText(b)}` });
    else out.push({ name, from: min(a), to: min(b), text: `${clockText(a)} – ${clockText(b)}` });
  });
  return out;
}
export const TimetableFace: React.FC<FaceProps> = ({ options, edit, h }) => {
  const t = useMemo(() => readTimetable(options), [options]), full = t.rows.some((r) => r.some((c) => c.trim()));
  const [at, setAt] = useState(() => Math.floor(Date.now() / 60_000));
  const box = useTick((_, now) => { const m = Math.floor(now / 60_000); if (m !== at) setAt(m); }, [at]);
  if (!full) return <Blank icon={School} title="Your timetable" text="Now, next, and how long is left of the lesson" act="Write it" onAct={edit} />;
  const d = new Date(at * 60_000), now = d.getHours() * 60 + d.getMinutes(), week = (d.getDay() + 6) % 7;
  // Today until its last lesson is over, then the next day that has any.
  let far = 0, day = week, today = week < t.days ? lessonsOf(t, week) : [];
  if (!today.length || now >= today[today.length - 1].to) for (far = 1; far <= 7; far += 1) { day = (week + far) % 7; today = day < t.days ? lessonsOf(t, day) : []; if (today.length) break; }
  const cur = far ? undefined : today.find((l) => now >= l.from && now < l.to), next = far ? today[0] : today.find((l) => l.from > now);
  const name = far === 0 ? 'Today' : far === 1 ? 'Tomorrow' : new Date(d.getFullYear(), d.getMonth(), d.getDate() + far).toLocaleDateString(LANG, { weekday: 'long' });
  const head = cur ?? next;
  return (
    <div className="hx hx-lessons" ref={box}>
      <Top icon={School}>{cur ? 'Now' : far ? name : 'Next'}</Top>
      {head && (
        <div className="hx-lesson" style={{ '--hue': hue(head.name) } as React.CSSProperties}>
          <strong>{head.name}</strong>
          <small>{cur ? <>{span(cur.to - now)} left<span>, until {head.text.split(' – ')[1]}</span></> : far ? `Begins at ${head.text.split(' – ')[0]}` : <>In {span(head.from - now)}<span>, {head.text}</span></>}</small>
          {cur && <i><em style={{ transform: `scaleX(${((now - cur.from) / (cur.to - cur.from)).toFixed(3)})` }} /></i>}
        </div>
      )}
      {h >= 11 && (
        <ol>{today.filter((l) => l !== head).map((l) => <li key={l.from} data-past={(!far && l.to <= now) || undefined} style={{ '--hue': hue(l.name) } as React.CSSProperties}><i /><strong>{l.name}</strong><small>{l.text}</small></li>)}</ol>
      )}
      {h < 11 && cur && next && <p className="hx-note">Then {next.name}</p>}
    </div>
  );
};
