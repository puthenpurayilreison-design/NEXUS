/** NX COUNT page: the next moment large, then all the others. Not a calendar: only the dates you put in. Parts in modules/count/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { PageTitle } from '../components/PageHead';
import { motion } from 'framer-motion';
import { ArrowDown, ArrowUp, CalendarArrowDown, CalendarArrowUp, CalendarDays, Copy, Hourglass, LayoutGrid, Maximize2, Pencil, Pin, PinOff, Plus, Rows3, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { nexusRpc } from '../api/client';
import { ActionMenu, type MenuAction } from '../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal, isDialogOpen } from '../components/GlassUI';
import { Group, Pick, Row, Stepper, SwitchRow } from '../components/Rows';
import { Win } from '../components/Win';
import { isMotionDisabled } from '../utils/motion';
import { said, type Notify } from './files/JobList';
import { usePageDrop } from './files/bench';
import { Clock } from './count/Clock';
import { asPlan, CalendarOut, DatesIn, type Found, type Written } from './count/Dates';
import { Editor } from './count/Editor';
import { ICONS } from './count/icons';
import { TmdbSheet, TMDB_NOTICE } from './count/FilmPicker';
import { Immersive } from './count/Immersive';
import { CATEGORIES, countsChanged, dayText, everySecond, labelOf, left, stateOf, turnText, untilText, emptyPlan, type Category, type Count, type Plan, type Prefs, type Shelf } from './count/model';
import { systemState, tellSystem } from './count/reminders';
import { quick } from './count/quick';
import { partOf, Scene } from './count/Scene';
import { useTilt } from './count/tilt';
import { useHandoff } from '../utils/handoff';

export const NxCount: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [shelf, setShelf] = useState<Shelf | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const [find, setFind] = useState('');
  const [only, setOnly] = useState<Category | null>(null);
  const [editing, setEditing] = useState<{ count: Count | null } | null>(null);
  const [full, setFull] = useState<string | null>(null);
  const [drop, setDrop] = useState<Count | null>(null);
  const [options, setOptions] = useState(false);
  const [tmdb, setTmdb] = useState(false);
  const [system, setSystem] = useState(systemState);
  const [now, setNow] = useState(() => Date.now());
  const [begin, setBegin] = useState<Partial<Plan> | null>(null);
  const [dates, setDates] = useState<{ file?: File; url?: string } | 'ask' | null>(null);
  const [out, setOut] = useState<Written | null>(null);
  const [over, setOver] = useState(false);
  const from = useRef<DOMRect | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [held, setHeld] = useState<string | null>(null);
  const first = useRef<Category>('personal');
  const lastDrop = useRef<Count | null>(null);
  if (drop) lastDrop.current = drop;
  const lastEdit = useRef<Count | null>(null);
  if (editing) lastEdit.current = editing.count;

  const load = useCallback(async () => {
    try {
      setShelf(await nexusRpc<Shelf>('count_list'));
      setNow(Date.now());
      setLost(null);
    } catch (e: unknown) {
      setLost(said(e, 'The countdowns cannot be read.'));
    }
  }, []);
  useEffect(() => void load(), [load]);
  const changed = useCallback(async () => {
    await load();
    countsChanged();
  }, [load]);

  const prefs = shelf?.prefs;
  const still = isMotionDisabled() || Boolean(prefs?.calm);
  const counts = useMemo(() => shelf?.counts ?? [], [shelf]);
  useTilt(root, !still);
  useHandoff('count', (h) => {
    if (h.files?.length) return setDates({ file: h.files[0] });
    // A date out of a code: straight into the form.
    if (h.intent === 'ics' && h.text) return void nexusRpc<{ found: Found[] }>('count_dates', { text: h.text }).then((r) => addNew(asPlan(r.found[0])), (e: unknown) => notify(said(e, 'This date could not be read.'), 'error'));
    if (h.intent === 'dates') return setDates('ask');
    if (h.intent === 'new' && h.text) return addNew(quick(h.text));
    if (!h.intent?.startsWith('show:')) return;
    from.current = null;
    setFull(h.intent.slice(5));
  });
  const wish = useMemo(() => quick(find), [find]);
  /** The address of a calendar, where a name would be. */
  const feed = /^webcals?:\/\/\S+$|^https?:\/\/\S+(\.ics|\/ical\/)\S*$/i.test(find.trim()) ? find.trim() : null;
  usePageDrop((dt) => { const f = Array.from(dt.files).find((x) => /\.(ics|ical|vcf|csv|tsv|xlsx?|xlsm|ods)$/i.test(x.name)); if (!f) return false; setDates({ file: f }); return undefined; }, (t) => setOver(t !== null), /^(?!.*(calendar|card|csv|tab-separated|excel|sheet))/);

  // The page is drawn again only when one of them begins, ends or comes near.
  useEffect(() => {
    if (!counts.length || !prefs) return undefined;
    const edges = counts.flatMap((c) => [c.target_ms - prefs.near_days * 86_400_000, c.target_ms, c.until_ms]);
    let seen = Date.now();
    return everySecond((t) => {
      const from = seen;
      seen = t;
      if (!edges.some((e) => e > from && e <= t)) return;
      // A yearly one that is over goes on to the next year: only the engine knows where.
      if (counts.some((c) => c.until_ms > from && c.until_ms <= t && c.repeat !== 'none')) void load();
      else setNow(t);
    });
  }, [counts, prefs, load]);

  const { up, past } = useMemo(() => {
    const q = wish ? '' : find.trim().toLowerCase();
    const fits = counts.filter((c) => (!only || c.category === only) && (!q || [c.title, c.note, c.place, c.film?.director, labelOf(c.category)].join(' ').toLowerCase().includes(q)));
    const order = (a: Count, b: Count) =>
      Number(b.pinned) - Number(a.pinned) || (prefs?.sort === 'own' ? a.place_in_list - b.place_in_list : prefs?.sort === 'name' ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) : a.target_ms - b.target_ms);
    const over = (c: Count) => stateOf(c, now, 7) === 'past';
    return { up: fits.filter((c) => !over(c)).sort(order), past: fits.filter(over).sort((a, b) => b.target_ms - a.target_ms) };
  }, [counts, only, find, wish, prefs?.sort, now]);
  const all = useMemo(() => [...up, ...past], [up, past]);
  const shown = all.find((c) => c.id === full) ?? null;
  const used = CATEGORIES.filter((k) => counts.some((c) => c.category === k.id));
  useEffect(() => {
    if (only && !used.some((k) => k.id === only)) setOnly(null);
  }, [only, used]);

  const run = async (cmd: string, args: Record<string, unknown>, wrong: string): Promise<boolean> => {
    try {
      await nexusRpc(cmd, args);
      await changed();
      return true;
    } catch (e: unknown) {
      notify(said(e, wrong), 'error');
      return false;
    }
  };
  const setPrefs = async (part: Partial<Prefs>) => {
    if (!shelf) return;
    const next = { ...shelf.prefs, ...part };
    setShelf({ ...shelf, prefs: next });
    await run('count_prefs', { ...next }, 'It could not be saved.');
  };
  /** Puts `id` in the place of `to`, in the order the user sees. */
  const put = async (id: string, to: string) => {
    const ids = up.map((c) => c.id);
    const from = ids.indexOf(id), at = ids.indexOf(to);
    if (from < 0 || at < 0 || from === at) return;
    ids.splice(at, 0, ids.splice(from, 1)[0]);
    const rest = counts.map((c) => c.id).filter((x) => !ids.includes(x));
    if (prefs && prefs.sort !== 'own') await nexusRpc('count_prefs', { ...prefs, sort: 'own' }).catch(() => undefined);
    await run('count_order', { ids: [...ids, ...rest] }, 'The order could not be saved.');
  };
  const askSystem = async (on: boolean) => {
    if (on && systemState() === 'ask') await Notification.requestPermission().catch(() => undefined);
    setSystem(systemState());
    if (on && systemState() !== 'on') return notify('The system does not let NEXUS show notifications. The reminders still appear inside NEXUS.', 'info');
    await setPrefs({ system: on });
    if (on && !(await tellSystem('NX COUNT', 'Reminders will look like this.'))) notify('The system did not confirm that it showed the notification.', 'info');
    return undefined;
  };
  const leave = useCallback(() => setFull(null), []);
  const step = useCallback((by: number) => setFull((id) => all[(all.findIndex((c) => c.id === id) + by + all.length) % all.length]?.id ?? null), [all]);

  const show = (id: string, el: Element | null) => {
    from.current = el?.closest('.nc-card, .nc-line-row')?.getBoundingClientRect() ?? null;
    setFull(id);
  };
  const addNew = (plan: Partial<Plan> | null = null) => {
    setBegin(plan);
    setEditing({ count: null });
  };
  /** The island says how long it is. */
  const tell = (title: string, at: number) => {
    const { d, h } = left(at, Date.now());
    notify(at <= Date.now() ? 'It is today.' : d ? `${d} ${d === 1 ? 'day' : 'days'} to go.` : `${h} ${h === 1 ? 'hour' : 'hours'} to go.`, 'success', { kind: 'count', title });
  };
  const addWish = async () => {
    if (!wish) return;
    if (await run('count_save', { id: null, plan: { ...emptyPlan(wish.category), ...wish } }, 'It could not be saved.')) {
      setFind((now) => (now === find ? '' : now)); // the next one may be typed already
      tell(wish.title, new Date(`${wish.date}T${wish.time ?? '00:00'}`).getTime());
    }
  };
  const toCalendar = async (ids: string[] | null) => {
    try {
      setOut(await nexusRpc<Written>('count_calendar', ids ? { ids } : {}));
    } catch (e: unknown) {
      notify(said(e, 'The calendar could not be written.'), 'error');
    }
  };
  // N for a new one, / for the search, V for the other view: only when nobody is writing.
  const keys = useRef({ add: () => {}, view: () => {} });
  keys.current = { add: () => addNew(), view: () => void setPrefs({ view: prefs?.view === 'compact' ? 'cards' : 'compact' }) };
  const busyView = full !== null;
  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (busyView || e.ctrlKey || e.metaKey || e.altKey || isDialogOpen() || (e.target as Element | null)?.closest?.('input, textarea, select, [role="menu"], [contenteditable]')) return;
      const k = e.key.toLowerCase();
      if (k === 'n') keys.current.add();
      else if (k === 'v') keys.current.view();
      else if (k === '/') search.current?.focus();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', press);
    return () => window.removeEventListener('keydown', press);
  }, [busyView]);

  const menu = (c: Count): MenuAction[] => {
    const i = up.indexOf(c);
    const near = (n: number) => up[i + n] && up[i + n].pinned === c.pinned;
    return [
      { id: 'full', label: 'Open large', icon: Maximize2, run: () => show(c.id, null) },
      { id: 'edit', label: 'Edit', icon: Pencil, run: () => setEditing({ count: c }) },
      { id: 'pin', label: c.pinned ? 'Unpin' : 'Pin to the top', icon: c.pinned ? PinOff : Pin, run: () => void run('count_pin', { id: c.id, on: !c.pinned }, 'It could not be pinned.') },
      { id: 'calendar', label: 'Put it in a calendar', icon: CalendarArrowDown, run: () => void toCalendar([c.id]) },
      { id: 'copy', label: 'Duplicate', icon: Copy, run: () => void run('count_duplicate', { id: c.id }, 'It could not be copied.') },
      ...(i >= 0 && near(-1) ? [{ id: 'up', label: 'Move earlier', icon: ArrowUp, run: () => void put(c.id, up[i - 1].id) }] : []),
      ...(i >= 0 && near(1) ? [{ id: 'down', label: 'Move later', icon: ArrowDown, run: () => void put(c.id, up[i + 1].id) }] : []),
      { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setDrop(c) },
    ];
  };

  const card = (c: Count, lead = false) => {
    const Icon = ICONS[c.category];
    const line = [turnText(c), untilText(c), c.place].filter(Boolean).join(' · ');
    return (
      <motion.article
        key={c.id}
        layout={still ? false : 'position'}
        transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        className="nc-card nx-night"
        data-cat={c.category}
        data-look={c.look || undefined}
        data-state={stateOf(c, now, prefs?.near_days ?? 7)}
        data-lead={lead || undefined}
        data-held={held === c.id || undefined}
        data-testid="count-card"
      >
        <div
          className="nc-hit"
          data-hand="true"
          draggable={up.includes(c)}
          onDragStart={(e) => {
            const d = e as unknown as React.DragEvent;
            d.dataTransfer.effectAllowed = 'move';
            d.dataTransfer.setData('text/plain', c.title);
            setHeld(c.id);
          }}
          onDragEnd={() => setHeld(null)}
          onDragOver={(e) => held && held !== c.id && e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            if (held) void put(held, c.id);
            setHeld(null);
          }}
        >
          <Scene c={c} dir={shelf!.dir} large={lead} live={lead && !still && 'near'} />
          <button type="button" className="nc-open" aria-label={`Open ${c.title}`} onClick={(e) => show(c.id, e.currentTarget)} />
          {stateOf(c, now, 7) !== 'past' && c.target_ms > now && <i className="nc-bar" style={{ '--part': partOf(c, now) } as React.CSSProperties} aria-hidden="true" />}
          <div className="nc-text">
            <p className="nc-kind"><Icon className="w-3.5 h-3.5" /> {labelOf(c.category)}{c.pinned && <Pin className="w-3 h-3" aria-label="Pinned" />}</p>
            <h3 title={c.title}>{c.title}</h3>
            <p className="nc-when">{dayText(c)}</p>
            {line && <p className="nc-when">{line}</p>}
            <Clock c={c} big={lead} />
          </div>
        </div>
        <ActionMenu label={`More for ${c.title}`} actions={menu(c)} className="nc-more" testId="count-more" />
      </motion.article>
    );
  };
  const line = (c: Count) => {
    const Icon = ICONS[c.category];
    return (
      <li key={c.id} className="nc-line-row" data-cat={c.category} data-look={c.look || undefined} data-state={stateOf(c, now, prefs?.near_days ?? 7)} data-testid="count-row">
        <button type="button" onClick={(e) => show(c.id, e.currentTarget)}>
          <i className="nc-dot"><Icon className="w-[17px] h-[17px]" /></i>
          <span><strong>{c.title}</strong><small>{[dayText(c), turnText(c), untilText(c), c.place].filter(Boolean).join(' · ')}</small></span>
          {c.pinned && <Pin className="w-3.5 h-3.5" aria-label="Pinned" />}
          <Clock c={c} />
        </button>
        <ActionMenu label={`More for ${c.title}`} actions={menu(c)} testId="count-more" />
      </li>
    );
  };

  const n = counts.filter((c) => stateOf(c, now, 7) !== 'past').length;
  const compact = prefs?.view === 'compact';
  return (
    <div className="nc" data-still={still} data-over={over || undefined} ref={root}>
      <Win
        testId="nx-count"
        left={<div><PageTitle id="count" /><p>{shelf ? (n ? `${n} ${n === 1 ? 'moment' : 'moments'} to wait for` : 'Your countdowns') : lost ? 'Your countdowns' : 'One moment'}</p></div>}
        middle={shelf && (
          <label className="nx-field nc-search"><Search className="w-4 h-4" /><input ref={search} type="text" value={find} onChange={(e) => setFind(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && wish) void addWish(); else if (e.key === 'Escape') setFind(''); }} placeholder="Search, or write: Lisbon 14 Jan 7:40" aria-label="Search, or write a name and a date to add it" autoComplete="off" spellCheck={false} data-testid="count-search" /></label>
        )}
        right={
          <>
            <button type="button" className="nx-win-do" aria-label="Add countdown" data-testid="count-add" disabled={!shelf} title="New countdown (N)" onClick={() => addNew()}><Plus size={16} /> <span>Add countdown</span></button>
            {counts.length > 0 && <button type="button" className="nx-icon-btn" aria-label={compact ? 'Show cards' : 'Show a list'} title={compact ? 'Show cards' : 'Show a list'} data-testid="count-view" onClick={() => void setPrefs({ view: compact ? 'cards' : 'compact' })}>{compact ? <LayoutGrid className="w-4 h-4" /> : <Rows3 className="w-4 h-4" />}</button>}
            {shelf && <ActionMenu label="Calendar" icon={<CalendarDays className="w-4 h-4" />} testId="count-dates-menu" actions={[
              { id: 'in', label: 'Take dates in', icon: CalendarArrowUp, run: () => setDates('ask') },
              ...(n > 0 ? [{ id: 'out', label: 'All into a calendar file', icon: CalendarArrowDown, run: () => void toCalendar(null) }] : []),
            ]} />}
            <button type="button" className="nx-icon-btn" aria-label="Options" title="Options" disabled={!shelf} data-testid="count-options" onClick={() => (setSystem(systemState()), setOptions(true))}><SlidersHorizontal className="w-4 h-4" /></button>
          </>
        }
      >
        {feed && !wish && (
          <div className="nc-wish" data-testid="count-feed">
            <i className="nc-dot" data-cat="custom"><CalendarDays className="w-[17px] h-[17px]" /></i>
            <span><strong>The address of a calendar</strong><small>{feed}</small></span>
            <GlassButton size="sm" variant="primary" onClick={() => (setDates({ url: feed }), setFind(''))}>Read its dates</GlassButton>
          </div>
        )}
        {wish && (
          <div className="nc-wish" data-cat={wish.category} data-testid="count-wish">
            <i className="nc-dot">{React.createElement(ICONS[wish.category], { className: 'w-[17px] h-[17px]' })}</i>
            <span><strong>{wish.title}</strong><small>{dayText({ target_date: wish.date, time: wish.time, zone: null }, true)}</small></span>
            <GlassButton size="sm" variant="ghost" onClick={() => (addNew(wish), setFind(''))}>More</GlassButton>
            <GlassButton size="sm" variant="primary" testId="count-wish-add" onClick={() => void addWish()}>Add</GlassButton>
          </div>
        )}
        {lost && !shelf ? (
          <div className="md-empty"><Hourglass className="w-9 h-9" strokeWidth={1.5} /><h3>The countdowns cannot be read</h3><p>{lost}</p><GlassButton variant="primary" onClick={() => void load()}>Try again</GlassButton></div>
        ) : !shelf ? <div className="md-empty" /> : counts.length === 0 ? (
          <div className="nc-first" data-testid="count-empty">
            <h3>What are you waiting for?</h3>
            <p>Choose a kind, write the day. NX COUNT does the rest.</p>
            <div>
              {CATEGORIES.map((k) => (
                <button key={k.id} type="button" className="nc-card" data-cat={k.id} onClick={() => (setOnly(null), (first.current = k.id), addNew())}>
                  <Scene c={{ look: '', category: k.id, image: null, film: null, since_ms: 0, target_ms: Date.now() * 1.6 }} dir="" />
                  <span className="nc-text"><strong>{k.label}</strong><small>{k.hint}</small></span>
                </button>
              ))}
            </div>
            <button type="button" className="nc-first-in" data-testid="count-empty-dates" onClick={() => setDates('ask')}><CalendarDays size={17} /> Or take them from a calendar, your contacts or a table</button>
          </div>
        ) : (
          <div className="nc-body">
            {used.length > 1 && (
              <div className="nc-chips" role="group" aria-label="Kinds">
                <button type="button" aria-pressed={!only} onClick={() => setOnly(null)}>All</button>
                {used.map((k) => <button key={k.id} type="button" aria-pressed={only === k.id} onClick={() => setOnly(only === k.id ? null : k.id)}>{k.label}</button>)}
              </div>
            )}
            {all.length === 0 && <p className="vt-none">Nothing found.</p>}
            {compact ? (
              <ul className="nc-lines">{up.map(line)}</ul>
            ) : (
              <div className="nc-grid" data-one={up.length === 1}>{up.map((c, i) => card(c, i === 0))}</div>
            )}
            {past.length > 0 && <><h4>Past</h4>{compact ? <ul className="nc-lines">{past.map(line)}</ul> : <div className="nc-grid" data-past="true">{past.map((c) => card(c))}</div>}</>}
            {counts.some((c) => c.film?.id) && <p className="nc-notice">{TMDB_NOTICE}</p>}
          </div>
        )}
      </Win>

      {shelf && (
        <Editor
          open={editing !== null}
          count={editing ? editing.count : lastEdit.current}
          startIn={first.current}
          begin={begin}
          dir={shelf.dir}
          movies={shelf.movies}
          notify={notify}
          onClose={() => (setEditing(null), setBegin(null), (first.current = 'personal'))}
          onKey={() => setTmdb(true)}
          onSaved={async (c) => {
            await changed();
            tell(c.title, c.target_ms);
          }}
        />
      )}
      {shown && <Immersive c={shown} dir={shelf!.dir} still={still} from={from.current} more={all.length > 1} onStep={step} onEdit={() => (setFull(null), setEditing({ count: shown }))} onClose={leave} />}
      <DatesIn open={dates !== null} given={dates === 'ask' ? null : dates} notify={notify} onOne={(p) => addNew(p)} onClose={() => setDates(null)} onChanged={changed} />
      <CalendarOut file={out} notify={notify} onClose={() => setOut(null)} />
      <TmdbSheet open={tmdb} hasKey={Boolean(shelf?.movies)} notify={notify} onClose={() => setTmdb(false)} onChanged={() => void load()} />
      <ConfirmDialog
        open={drop !== null}
        title={`Delete ${lastDrop.current?.title ?? ''}?`}
        message="The countdown and its picture are gone for good."
        confirmLabel="Delete"
        confirmTestId="count-delete-yes"
        onCancel={() => setDrop(null)}
        onConfirm={() => drop && void run('count_delete', { id: drop.id }, 'It could not be deleted.')}
      />
      {prefs && (
        <GlassModal open={options} title="NX COUNT" onClose={() => setOptions(false)} maxWidth="max-w-lg" unsaved={false} testId="count-options-sheet">
          <div className="grid gap-5">
            <Group>
              <Row title="Order">
                <Pick value={prefs.sort} onChange={(e) => void setPrefs({ sort: e.target.value as Prefs['sort'] })} testId="count-sort" aria-label="Order">
                  <option value="soon">The nearest first</option>
                  <option value="own">My own order</option>
                  <option value="name">By name</option>
                </Pick>
              </Row>
              <Row title="Near" note="From here on a countdown is marked as near."><Stepper label="Days before" value={prefs.near_days} min={1} max={90} unit={prefs.near_days === 1 ? 'day' : 'days'} onChange={(v) => void setPrefs({ near_days: v })} /></Row>
              <SwitchRow title="Still pictures" note={isMotionDisabled() ? 'Motion is off for all of NEXUS.' : 'No movement and no confetti here.'} on={still} off={isMotionDisabled()} onChange={(calm) => void setPrefs({ calm })} testId="count-calm" />
            </Group>
            <Group title="Reminders" note="NEXUS has to be open. What is due while it is closed is told when you open it next.">
              <SwitchRow
                title="Also as a notification of the system"
                note={system === 'on' ? 'The system allows it.' : system === 'blocked' ? 'The system blocks notifications of NEXUS.' : system === 'none' ? 'Not possible in this window.' : 'The system will ask you first.'}
                on={prefs.system && system === 'on'}
                off={system === 'none' || system === 'blocked'}
                onChange={(on) => void askSystem(on)}
                testId="count-system"
              />
            </Group>
            <Group title="Films" note={TMDB_NOTICE}>
              <Row title="TMDB" note={shelf?.movies ? 'Your key is saved.' : 'Finds a film with its poster. Needs your own free key.'}><GlassButton size="sm" onClick={() => setTmdb(true)} testId="count-tmdb-open">{shelf?.movies ? 'Change' : 'Set up'}</GlassButton></Row>
            </Group>
          </div>
        </GlassModal>
      )}
    </div>
  );
};
