/** NX COUNT page: the next moment large, then all the others. Not a calendar: only the dates you put in. Parts in modules/count/. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ArrowDown, ArrowUp, Copy, Hourglass, LayoutGrid, Maximize2, Pencil, Pin, PinOff, Plus, Rows3, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { nexusRpc } from '../api/client';
import { ActionMenu, type MenuAction } from '../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal } from '../components/GlassUI';
import { Group, Pick, Row, Stepper, SwitchRow } from '../components/Rows';
import { Win } from '../components/Win';
import { isMotionDisabled } from '../utils/motion';
import { said, type Notify } from './files/JobList';
import { Clock } from './count/Clock';
import { Editor, ICONS } from './count/Editor';
import { TmdbSheet, TMDB_NOTICE } from './count/FilmPicker';
import { Immersive } from './count/Immersive';
import { CATEGORIES, countsChanged, dayText, everySecond, labelOf, stateOf, turnText, type Category, type Count, type Prefs, type Shelf } from './count/model';
import { systemState, tellSystem } from './count/reminders';
import { Scene } from './count/Scene';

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
    const q = find.trim().toLowerCase();
    const fits = counts.filter((c) => (!only || c.category === only) && (!q || [c.title, c.note, c.place, c.film?.director, labelOf(c.category)].join(' ').toLowerCase().includes(q)));
    const order = (a: Count, b: Count) =>
      Number(b.pinned) - Number(a.pinned) || (prefs?.sort === 'own' ? a.place_in_list - b.place_in_list : prefs?.sort === 'name' ? a.title.localeCompare(b.title, undefined, { sensitivity: 'base', numeric: true }) : a.target_ms - b.target_ms);
    const over = (c: Count) => stateOf(c, now, 7) === 'past';
    return { up: fits.filter((c) => !over(c)).sort(order), past: fits.filter(over).sort((a, b) => b.target_ms - a.target_ms) };
  }, [counts, only, find, prefs?.sort, now]);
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

  const menu = (c: Count): MenuAction[] => {
    const i = up.indexOf(c);
    const near = (n: number) => up[i + n] && up[i + n].pinned === c.pinned;
    return [
      { id: 'full', label: 'Open large', icon: Maximize2, run: () => setFull(c.id) },
      { id: 'edit', label: 'Edit', icon: Pencil, run: () => setEditing({ count: c }) },
      { id: 'pin', label: c.pinned ? 'Unpin' : 'Pin to the top', icon: c.pinned ? PinOff : Pin, run: () => void run('count_pin', { id: c.id, on: !c.pinned }, 'It could not be pinned.') },
      { id: 'copy', label: 'Duplicate', icon: Copy, run: () => void run('count_duplicate', { id: c.id }, 'It could not be copied.') },
      ...(i >= 0 && near(-1) ? [{ id: 'up', label: 'Move earlier', icon: ArrowUp, run: () => void put(c.id, up[i - 1].id) }] : []),
      ...(i >= 0 && near(1) ? [{ id: 'down', label: 'Move later', icon: ArrowDown, run: () => void put(c.id, up[i + 1].id) }] : []),
      { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setDrop(c) },
    ];
  };

  const card = (c: Count, lead = false) => {
    const Icon = ICONS[c.category];
    const line = [turnText(c), c.place].filter(Boolean).join(' · ');
    return (
      <motion.article
        key={c.id}
        layout={still ? false : 'position'}
        transition={{ type: 'spring', stiffness: 420, damping: 38 }}
        className="nc-card"
        data-cat={c.category}
        data-look={c.look || undefined}
        data-state={stateOf(c, now, prefs?.near_days ?? 7)}
        data-lead={lead || undefined}
        data-held={held === c.id || undefined}
        data-testid="count-card"
      >
        <div
          className="nc-hit"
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
          <Scene c={c} dir={shelf!.dir} large={lead} />
          <button type="button" className="nc-open" aria-label={`Open ${c.title}`} onClick={() => setFull(c.id)} />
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
        <button type="button" onClick={() => setFull(c.id)}>
          <i className="nc-dot"><Icon className="w-[17px] h-[17px]" /></i>
          <span><strong>{c.title}</strong><small>{[dayText(c), turnText(c), c.place].filter(Boolean).join(' · ')}</small></span>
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
    <div className="nc" data-still={still}>
      <Win
        testId="nx-count"
        left={<div><h2>NX COUNT</h2><p>{shelf ? (n ? `${n} ${n === 1 ? 'moment' : 'moments'} to wait for` : 'Your countdowns') : 'One moment'}</p></div>}
        middle={counts.length > 0 && (
          <label className="nx-field nc-search"><Search className="w-4 h-4" /><input type="text" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Search" aria-label="Search in the countdowns" data-testid="count-search" /></label>
        )}
        right={
          <>
            <button type="button" className="nx-win-do" data-testid="count-add" disabled={!shelf} onClick={() => setEditing({ count: null })}><Plus size={16} /> <span>Add countdown</span></button>
            {counts.length > 0 && <button type="button" className="nx-icon-btn" aria-label={compact ? 'Show cards' : 'Show a list'} title={compact ? 'Show cards' : 'Show a list'} data-testid="count-view" onClick={() => void setPrefs({ view: compact ? 'cards' : 'compact' })}>{compact ? <LayoutGrid className="w-4 h-4" /> : <Rows3 className="w-4 h-4" />}</button>}
            <button type="button" className="nx-icon-btn" aria-label="Options" title="Options" disabled={!shelf} data-testid="count-options" onClick={() => (setSystem(systemState()), setOptions(true))}><SlidersHorizontal className="w-4 h-4" /></button>
          </>
        }
      >
        {lost && !shelf ? (
          <div className="md-empty"><Hourglass className="w-9 h-9" strokeWidth={1.5} /><h3>The countdowns cannot be read</h3><p>{lost}</p><GlassButton variant="primary" onClick={() => void load()}>Try again</GlassButton></div>
        ) : !shelf ? <div className="md-empty" /> : counts.length === 0 ? (
          <div className="nc-first" data-testid="count-empty">
            <h3>What are you waiting for?</h3>
            <p>Choose a kind, write the day. NX COUNT does the rest.</p>
            <div>
              {CATEGORIES.map((k) => (
                <button key={k.id} type="button" className="nc-card" data-cat={k.id} onClick={() => (setOnly(null), (first.current = k.id), setEditing({ count: null }))}>
                  <Scene c={{ category: k.id, image: null, film: null, since_ms: 0, target_ms: Date.now() * 1.6 }} dir="" />
                  <span className="nc-text"><strong>{k.label}</strong><small>{k.hint}</small></span>
                </button>
              ))}
            </div>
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
          dir={shelf.dir}
          movies={shelf.movies}
          notify={notify}
          onClose={() => (setEditing(null), (first.current = 'personal'))}
          onKey={() => setTmdb(true)}
          onSaved={async () => changed()}
        />
      )}
      {shown && <Immersive c={shown} dir={shelf!.dir} still={still} more={all.length > 1} onStep={step} onEdit={() => (setFull(null), setEditing({ count: shown }))} onClose={leave} />}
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
