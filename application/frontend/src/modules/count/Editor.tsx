/** NX COUNT: makes a countdown or changes one. What is written shows at once on the card above. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, Plus, X } from 'lucide-react';
import { nexusRpc, stageWorkspaceFile } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { FilmPicker, type Picked } from './FilmPicker';
import { ICONS } from './icons';
import { Scene } from './Scene';
import { coming, YEAR } from './school';
import { before, CATEGORIES, dayText, emptyPlan, here, LOOKS, pictureOf, planOf, REMINDERS, type Category, type Count, type Plan } from './model';
import { PICTURES } from '../../utils/upright';

const TITLE_HINT: Record<Category, string> = { birthday: 'Whose birthday is it?', movie: 'Title of the film', travel: 'Name of the trip', school: 'Test, holidays, last lesson…', anniversary: 'What do you celebrate?', personal: 'What are you waiting for?', custom: 'What are you waiting for?' };
const DATE_NAME: Record<Category, string> = { birthday: 'Birthday', movie: 'Day it is out', travel: 'Departure', school: 'Day', anniversary: 'The first day', personal: 'Date', custom: 'Date' };

const ZONES: string[] = (() => {
  try {
    return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
  } catch {
    return [here(), 'UTC'];
  }
})();

export const Editor: React.FC<{
  open: boolean;
  count: Count | null;
  startIn: Category;
  /** Already written in the quick line. */
  begin: Partial<Plan> | null;
  dir: string;
  movies: boolean;
  notify: Notify;
  onClose: () => void;
  onKey: () => void;
  onSaved: (c: Count) => Promise<void>;
}> = ({ open, count, startIn, begin, dir, movies, notify, onClose, onKey, onSaved }) => {
  const [p, setP] = useState<Plan | null>(null);
  const [age, setAge] = useState(false);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState(false);
  const last = useRef<Plan | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const start = useRef('');
  const put = (part: Partial<Plan>) => setP((x) => (x ? { ...x, ...part } : x));

  useEffect(() => {
    if (!open) {
      // What was written before must not count as unsaved the next time.
      setP(null);
      return;
    }
    const plan = count ? planOf(count) : { ...emptyPlan(begin?.category ?? startIn), ...begin };
    start.current = begin ? '' : JSON.stringify(plan);
    setP(plan);
    setAge(Boolean(plan.born));
    // Only a new opening fills the form again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, count?.id]);
  if (p) last.current = p;
  const v = open ? p : last.current;

  const seen = useMemo(() => {
    if (!v) return null;
    const soon = Date.now();
    return { ...v, since_ms: soon - 1, target_ms: soon + 1 };
  }, [v]);

  const kind = (category: Category) =>
    setP((x) => {
      if (!x) return x;
      const yearly = category === 'birthday' || category === 'anniversary';
      const was = x.category === 'birthday' || x.category === 'anniversary';
      return { ...x, category, school_week: category === 'school' ? x.school_week || 6 : 0, repeat: yearly ? 'yearly' : was && x.repeat === 'yearly' ? 'none' : x.repeat };
    });

  const picture = async (f: File | undefined) => {
    if (!f) return;
    setTaking(true);
    try {
      const st = await stageWorkspaceFile(f);
      const r = await nexusRpc<{ name: string }>('count_picture', { path: st.staged_path });
      put({ image: r.name });
    } catch (e: unknown) {
      notify(said(e, 'This picture could not be used.'), 'error');
    } finally {
      setTaking(false);
    }
  };

  const film = (f: Picked) => {
    const today = new Date().toLocaleDateString('sv-SE');
    put({
      title: f.title,
      film: { id: f.id, title: f.title, year: f.year, overview: f.overview, director: f.director, cast: f.cast, poster: f.poster, backdrop: f.backdrop },
      // A film that is out already has another date to wait for: the user says which.
      ...(f.release_date && f.release_date >= today ? { date: f.release_date } : {}),
    });
    if (f.release_date && f.release_date < today) notify(`It came out on ${dayText({ target_date: f.release_date, time: null, zone: null })}. Choose the day you are waiting for.`, 'info');
  };

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!p || busy) return;
    setBusy(true);
    try {
      const plan: Plan = {
        ...p,
        title: p.title.trim(),
        // The age is reckoned from the birthday itself: the year written there is the year of birth.
        born: p.category === 'birthday' && age ? p.date : null,
        film: p.category === 'movie' ? p.film : null,
        ends: p.repeat === 'none' ? null : p.ends,
        stops: p.stops.filter((s) => s.date),
        zone: p.time ? p.zone : null,
      };
      const c = await nexusRpc<Count>('count_save', { id: count?.id ?? null, plan });
      await onSaved(c);
      onClose();
    } catch (x: unknown) {
      notify(said(x, 'It could not be saved.'), 'error');
    } finally {
      setBusy(false);
    }
  };

  const stop = (i: number, part: Partial<Plan['stops'][number]>) => put({ stops: v!.stops.map((s, n) => (n === i ? { ...s, ...part } : s)) });

  return (
    <GlassModal open={open} title={count ? 'Edit countdown' : 'New countdown'} onClose={onClose} maxWidth="max-w-2xl" testId="count-editor" unsaved={p ? JSON.stringify(p) !== start.current : false}>
      {v && seen && (
        <form className="vt-form pd-side nc-form" onSubmit={(e) => void save(e)}>
          <div className="nc-kinds" role="radiogroup" aria-label="Kind of countdown">
            {CATEGORIES.map((c) => {
              const Icon = ICONS[c.id];
              return (
                <button key={c.id} type="button" role="radio" aria-checked={v.category === c.id} data-cat={c.id} title={c.hint} data-testid={`count-kind-${c.id}`} onClick={() => kind(c.id)}>
                  <i><Icon className="w-[18px] h-[18px]" /></i>
                  <span>{c.label}</span>
                </button>
              );
            })}
          </div>
          <div className="nc-card nc-try" data-wide="true" data-cat={v.category} data-look={v.look || undefined} aria-hidden="true">
            <Scene c={seen} dir={dir} />
            <div className="nc-text"><h3>{v.title || TITLE_HINT[v.category]}</h3><p>{v.date ? dayText({ target_date: v.date, time: v.time, zone: v.zone }) : 'No date yet'}</p></div>
          </div>

          {v.category === 'school' && (
            <div className="pd-field" data-wide="true">
              <span>Ready to choose</span>
              <div className="nc-chips">
                {coming().map((d) => <button key={d.label} type="button" aria-pressed={v.title === d.plan.title && v.date === d.plan.date} data-testid="count-school-date" onClick={() => put(d.plan)}>{d.label}</button>)}
                {(['Next break', 'End of lessons'] as const).map((x) => <button key={x} type="button" aria-pressed={v.title === x} data-testid="count-school-day" onClick={() => put({ title: x, date: new Date().toLocaleDateString('sv-SE'), time: v.time ?? (x === 'Next break' ? '10:55' : '13:00'), repeat: v.school_week === 5 ? 'week5' : 'week6', reminders: [] })}>{x}, every day</button>)}
              </div>
              <small>Holidays of {YEAR}: your school can add days. For breaks and lessons set the time of your school below.</small>
            </div>
          )}
          {v.category === 'movie' && <div data-wide="true"><FilmPicker hasKey={movies} onKey={onKey} onPick={film} notify={notify} /></div>}

          <label className="pd-field" data-wide="true">
            <span>Name</span>
            <input type="text" required maxLength={120} value={v.title} onChange={(e) => put({ title: e.target.value })} placeholder={TITLE_HINT[v.category]} data-testid="count-title" autoComplete="off" />
          </label>
          {v.category === 'travel' && (
            <label className="pd-field" data-wide="true">
              <span>Where to</span>
              <input type="text" maxLength={120} value={v.place} onChange={(e) => put({ place: e.target.value })} placeholder="City or country" data-testid="count-place" autoComplete="off" />
            </label>
          )}
          <label className="pd-field">
            <span>{DATE_NAME[v.category]}</span>
            <input type="date" required min="1000-01-01" max="9000-12-31" value={v.date} onChange={(e) => put({ date: e.target.value })} data-testid="count-date" />
          </label>
          {/* Not a label: with a button inside, a click on the word would press the button. */}
          <div className="pd-field">
            <span>Time{v.time && <button type="button" className="vt-link" onClick={() => put({ time: null })}>Whole day</button>}</span>
            <input type="time" aria-label="Time" value={v.time?.slice(0, 5) ?? ''} onChange={(e) => put({ time: e.target.value || null })} data-testid="count-time" />
            {!v.time && <small>Left empty, it counts to the start of the day.</small>}
          </div>
          {v.category === 'birthday' && (
            <label className="nc-check" data-wide="true">
              <input type="checkbox" checked={age} onChange={(e) => setAge(e.target.checked)} data-testid="count-age" />
              <span>Show the age. The date above is the day of birth, with its year.</span>
            </label>
          )}
          {(v.category === 'travel' || v.stops.length > 0) && (
            <div className="pd-field nc-stops" data-wide="true">
              <span>
                Other dates
                <button type="button" className="vt-link" data-testid="count-add-stop" onClick={() => put({ stops: [...v.stops, { title: v.stops.length ? '' : 'Return', date: '', time: null }] })} disabled={v.stops.length >= 12}>
                  <Plus className="w-4 h-4" /> {v.stops.length ? 'Another one' : 'Add the return'}
                </button>
              </span>
              {v.stops.map((s, i) => (
                <div key={i}>
                  <input type="text" value={s.title} maxLength={80} onChange={(e) => stop(i, { title: e.target.value })} placeholder="Return, hotel, concert…" aria-label={`Name of date ${i + 1}`} autoComplete="off" />
                  <input type="date" required value={s.date} onChange={(e) => stop(i, { date: e.target.value })} aria-label={`Date ${i + 1}`} />
                  <input type="time" value={s.time?.slice(0, 5) ?? ''} onChange={(e) => stop(i, { time: e.target.value || null })} aria-label={`Time of date ${i + 1}`} />
                  <button type="button" className="nx-icon-btn" aria-label="Remove this date" onClick={() => put({ stops: v.stops.filter((_, n) => n !== i) })}><X className="w-4 h-4" /></button>
                </div>
              ))}
            </div>
          )}
          <label className="pd-field">
            <span>Comes back</span>
            <select className="md-select" value={v.repeat} onChange={(e) => put({ repeat: e.target.value as Plan['repeat'] })} data-testid="count-repeat">
              <option value="none">Never</option>
              <option value="daily">Every day</option>
              <option value="week5">Monday to Friday</option>
              <option value="week6">Monday to Saturday</option>
              <option value="weekly">Every week</option>
              <option value="monthly">Every month</option>
              <option value="yearly">Every year</option>
            </select>
          </label>
          {v.repeat !== 'none' && (
            <div className="pd-field">
              <span>Until{v.ends && <button type="button" className="vt-link" onClick={() => put({ ends: null })}>Without end</button>}</span>
              <input type="date" aria-label="Until" min={v.date} max="9000-12-31" value={v.ends ?? ''} onChange={(e) => put({ ends: e.target.value || null })} data-testid="count-ends" />
              {!v.ends && <small>Left empty, it never stops coming back.</small>}
            </div>
          )}
          {v.time ? (
            <label className="pd-field">
              <span>Time zone</span>
              <select className="md-select" value={v.zone ?? ''} onChange={(e) => put({ zone: e.target.value || null })} data-testid="count-zone">
                <option value="">Where I am ({here().split('/').pop()?.replace(/_/g, ' ')})</option>
                {ZONES.map((z) => <option key={z} value={z}>{z.replace(/_/g, ' ')}</option>)}
              </select>
            </label>
          ) : v.repeat === 'none' && <span />}
          {v.category === 'school' && (
            <label className="pd-field" data-wide="true">
              <span>Lessons on</span>
              <select className="md-select" value={v.school_week} onChange={(e) => { const w = Number(e.target.value); put({ school_week: w, ...(/^week/.test(v.repeat) && w ? { repeat: w === 5 ? 'week5' : 'week6' } : {}) }); }} data-testid="count-school-week">
                <option value={6}>Monday to Saturday</option>
                <option value={5}>Monday to Friday</option>
                <option value={0}>Do not count the days of lessons</option>
              </select>
            </label>
          )}
          <div className="pd-field" data-wide="true">
            <span>Remind me</span>
            <div className="nc-chips">
              {[...REMINDERS.map((r) => r.m), ...v.reminders.filter((m) => !REMINDERS.some((r) => r.m === m))].sort((a, b) => a - b).map((m) => {
                const on = v.reminders.includes(m);
                return <button key={m} type="button" aria-pressed={on} onClick={() => put({ reminders: on ? v.reminders.filter((x) => x !== m) : [...v.reminders, m] })}>{m ? `${before(m)} before` : v.time ? 'At the time' : 'On the day'}</button>;
              })}
            </div>
            <small>Told while NEXUS is open, or when you open it next.{v.time ? '' : ' At nine in the morning.'}</small>
          </div>
          <div className="pd-field" data-wide="true">
            <span>Look</span>
            <div className="nc-looks">
              {LOOKS.map((l) => <button key={l || 'own'} type="button" aria-pressed={v.look === l} aria-label={l || 'Colours of the category'} title={l === 'voyage' ? 'Voyage: a ship in 3D that gets there with the day' : l ? l[0].toUpperCase() + l.slice(1) : 'Colours of the category'} data-cat={v.category} data-look={l || undefined} onClick={() => put({ look: l })} />)}
              <button type="button" className="nc-own" data-has={Boolean(v.image)} disabled={taking} onClick={() => file.current?.click()} data-testid="count-picture">
                {v.image ? <img src={pictureOf(dir, v.image)!} alt="" /> : <ImagePlus className="w-4 h-4" />}
                <span>{taking ? 'Reading it…' : v.image ? 'Another picture' : v.category === 'movie' ? 'Your own poster or picture' : 'Your own picture'}</span>
              </button>
              {v.image && <button type="button" className="nx-icon-btn" aria-label="Remove the picture" onClick={() => put({ image: null })}><X className="w-4 h-4" /></button>}
              <input ref={file} type="file" hidden accept={PICTURES} data-testid="count-picture-input" onChange={(e) => (void picture(e.target.files?.[0]), (e.target.value = ''))} />
            </div>
          </div>
          <label className="pd-field" data-wide="true">
            <span>Note</span>
            <textarea rows={2} maxLength={4000} value={v.note} onChange={(e) => put({ note: e.target.value })} data-testid="count-note" />
          </label>
          <footer>
            <GlassButton variant="ghost" onClick={onClose}>Cancel</GlassButton>
            <GlassButton type="submit" variant="primary" loading={busy} testId="count-save">{count ? 'Save' : 'Add countdown'}</GlassButton>
          </footer>
        </form>
      )}
    </GlassModal>
  );
};
