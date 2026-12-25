import { useCard } from '../state/graphics';
import { noteCores } from './analyzer/coreLog';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Boxes, Copy, CornerUpRight, LayoutGrid, SlidersHorizontal, Sparkles, SquarePen, Trash2 } from 'lucide-react';
import type { AppSettings, ModuleId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { GlassButton } from '../components/GlassUI';
import { useLaSettings } from '../livingArt/laSettings';
import { useActivity } from '../state/activity';
import { onOverview, useOverview, useReading } from '../state/overview';
import { ActivityPanel } from './home/ActivityPanel';
import { IntakeBar } from './home/IntakeBar';
import { Launchpad } from './home/Launchpad';
import { PointMenu, type MenuAction } from '../components/ActionMenu';
import { isMotionDisabled } from '../utils/motion';
import { Backdrop } from './home/Backdrop';
import { Bar } from './home/Bar';
import { lookOf, newId, type HomePage } from './home/board';
import { Gallery } from './home/Gallery';
import { HomeGrid, type GridApi } from './home/HomeGrid';
import { Inspector, PageSheet } from './home/Inspector';
import { SheetLeft } from './home/Sheet';
import { kindOf } from './home/kinds';
import { Pages } from './home/Pages';
import { change, changePage, homeNow, loadHome, pageNow, redo, tellHome, undo, useHomeStore } from './home/store';
import type { Way } from './home/tidy';
import { NexusCore } from './home/NexusCore';
import { PerformancePanel } from './home/PerformancePanel';
import { RecentShelf } from './home/RecentShelf';
import { VaultPanel } from './home/VaultPanel';
import type { MetricId } from './home/model';
import { greeting, insightOf, metricsOf } from './home/model';

interface Props {
  settings: AppSettings;
  onNavigate: (mod: ModuleId) => void;
  onRefresh: () => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

/** What the blocks can do. A new reading does not go through here: each block takes its own part (state/overview.ts). */
const Doing = createContext<Props | null>(null);
const useShared = (): Props => useContext(Doing)!;
/** The resource that is open, and the one under the pointer: the rings and the tiles light up together. */
interface Seen {
  focus: MetricId | null;
  pointed: MetricId | null;
  setFocus: (next: React.SetStateAction<MetricId | null>) => void;
  setPointed: (id: MetricId | null) => void;
}
const Looking = createContext<Seen | null>(null);
const useSeen = (): Seen => useContext(Looking)!;
/** Holds what is looked at by itself, so that pointing at a ring draws only the rings and the tiles again. */
const Look: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [focus, setFocus] = useState<MetricId | null>('cpu');
  const [pointed, setPointed] = useState<MetricId | null>(null);
  return <Looking.Provider value={useMemo(() => ({ focus, pointed, setFocus, setPointed }), [focus, pointed])}>{children}</Looking.Provider>;
};

/** The computer as it is now, with the graphics card that was chosen. */
const useSystem = () => {
  const { s: system, card, choose } = useCard(useReading()?.system ?? null);
  const metrics = useMemo(() => (system ? metricsOf(system) : []), [system]);
  return { system, metrics, card, choose };
};

const ArtBlock: React.FC = () => {
  const { settings } = useShared(), { pointed, setPointed, setFocus } = useSeen();
  const [la] = useLaSettings();
  const { system, metrics } = useSystem();
  if (!system) return null;
  return (
    <div className="home-duo-art" data-testid="home-duo-art" data-size={la.size}>
      <NexusCore metrics={metrics} settings={settings} artOn={la.enabled} specs={system.specs} focus={pointed} onPoint={setPointed} onPick={setFocus} />
    </div>
  );
};

const TelemetryBlock: React.FC = () => {
  const { onNavigate } = useShared(), { focus, pointed, setFocus, setPointed } = useSeen();
  const { system, metrics, card, choose } = useSystem();
  if (!system) return null;
  return (
    <PerformancePanel
      system={system}
      metrics={metrics}
      focus={focus}
      pointed={pointed}
      onFocus={(id) => setFocus((cur) => (cur === id ? null : id))}
      card={card}
      onCard={choose}
      onPoint={setPointed}
      onNavigate={onNavigate}
    />
  );
};

const ActivityBlock: React.FC = () => {
  const { onNavigate, notify } = useShared();
  const now = useOverview((o) => ({ rx: o?.system.total_rx_bps ?? 0, tx: o?.system.total_tx_bps ?? 0, completed: o?.downloads.completed_count ?? 0 }));
  return <ActivityPanel {...now} onNavigate={onNavigate} notify={notify} />;
};

const VaultBlock: React.FC = () => {
  const { onNavigate, onRefresh, notify } = useShared();
  const vault = useOverview((o) => o?.vault ?? null);
  if (!vault) return null;
  return (
    <VaultPanel
      vault={vault}
      onNavigate={onNavigate}
      onLock={() => {
        nexusRpc('vault_lock')
          .then(() => {
            onRefresh();
            notify('The vault is locked.', 'success');
          })
          .catch((e: unknown) => notify(e instanceof Error ? e.message : 'The vault could not be locked.', 'error'));
      }}
    />
  );
};

const PagesBlock: React.FC = () => <Launchpad vaultOpen={useOverview((o) => Boolean(o?.vault.unlocked))} onNavigate={useShared().onNavigate} />;

const RecentBlock: React.FC = () => {
  const { onNavigate, notify } = useShared();
  return <RecentShelf files={useOverview((o) => o?.recent_files ?? null) ?? []} onNavigate={onNavigate} notify={notify} />;
};

const BLOCKS: Record<string, React.ReactElement> = {
  art: <ArtBlock />,
  telemetry: <TelemetryBlock />,
  downloads: <ActivityBlock />,
  vault: <VaultBlock />,
  quick_launch: <PagesBlock />,
  recent_files: <RecentBlock />,
};
const block = (id: string): React.ReactNode => BLOCKS[id] ?? null;

/** What there is to say about this computer now, and what can be done with Home. */
const Head: React.FC<{ says: boolean; editing: boolean; onOrder: () => void; onArrange: () => void }> = ({ says, editing, onOrder, onArrange }) => {
  const { onNavigate } = useShared();
  const { items } = useActivity();
  const insight = useOverview(useCallback((o) => (o ? insightOf(o, items) : null), [items]));
  if (!insight) return null;
  return (
    <header className="home-top" data-tone={insight.tone} data-quiet={!says || undefined}>
      {says && (
        <div>
          <h2 className="home-title" data-testid="home-headline">
            {greeting()} {insight.title}
          </h2>
          <p className="home-lead">
            {insight.detail}
            {insight.action && (
              <button type="button" onClick={() => insight.action && onNavigate(insight.action.module)}>
                {insight.action.label}
              </button>
            )}
          </p>
        </div>
      )}
      <div className="home-do">
        <GlassButton variant="ghost" testId="home-launch-cleaner-btn" onClick={() => onNavigate('cleaner')}>
          <Sparkles className="w-4 h-4" /> Clean up
        </GlassButton>
        <GlassButton variant="secondary" testId="home-organize-btn" title="Puts everything on this page in the best order" onClick={onOrder}>
          <Boxes className="w-4 h-4" /> Organize
        </GlassButton>
        <GlassButton variant="ghost" testId="customize-dashboard-btn" onClick={onArrange}>
          <SlidersHorizontal className="w-4 h-4" /> <span className="home-two" data-second={editing || undefined}><span aria-hidden={editing}>Customize</span><span aria-hidden={!editing}>Done</span></span>
        </GlassButton>
      </div>
    </header>
  );
};

/** The page that is open: its widgets, and everything that can be done with them. */
const Board: React.FC<{ page: HomePage; go: Props }> = ({ page, go }) => {
  const [editing, setEditing_] = useState(false), [ordering, setOrdering] = useState(false), [sheet, setSheet] = useState<'widgets' | 'page' | string | null>(null), [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const grid = useRef<GridApi>(null), home = useHomeStore((s) => s.home)!, look = lookOf(page), hide = useRef(0), still = isMotionDisabled();
  // From which side the page comes. The first one is simply there.
  const place = home.pages.findIndex((p) => p.id === page.id), came = useRef({ id: page.id, place, way: undefined as 'next' | 'before' | undefined });
  if (came.current.id !== page.id) came.current = { id: page.id, place, way: place >= came.current.place ? 'next' : 'before' };
  const setEditing = useCallback((on: boolean) => {
    setEditing_(on);
    if (!on) {
      setSheet(null);
      setOrdering(false);
    }
  }, []);
  const order = useCallback((way: Way) => {
    grid.current?.organize(way);
    setOrdering(true);
  }, []);
  // The ways are offered for a while, then they go by themselves.
  useEffect(() => {
    window.clearTimeout(hide.current);
    if (ordering && !editing) hide.current = window.setTimeout(() => setOrdering(false), 12_000);
    return () => window.clearTimeout(hide.current);
  }, [ordering, editing, page.way, page.items]);
  useEffect(() => {
    if (!editing && !ordering) return undefined;
    const key = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]');
      if (e.key === 'Escape' && !document.querySelector('.nx-modal, [role="menu"]')) return setEditing(false);
      if (typing || !(e.ctrlKey || e.metaKey)) return;
      const k = e.key.toLowerCase();
      if (k === 'z' && !e.shiftKey) undo();
      else if (k === 'y' || (k === 'z' && e.shiftKey)) redo();
      else return;
      e.preventDefault();
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [editing, ordering, setEditing]);

  const chosen = sheet && sheet !== 'widgets' && sheet !== 'page' ? page.items.find((i) => i.id === sheet) ?? null : null;
  const asked = menu ? page.items.find((i) => i.id === menu.id) : undefined, k = asked ? kindOf(asked.kind) : undefined;
  const edit = (id: string) => {
    setEditing(true);
    setSheet(id);
  };
  const actions: MenuAction[] = asked && k ? [
    { id: 'edit', label: 'Options', icon: SquarePen, run: () => edit(asked.id) },
    ...k.sizes.map(([w, h], i) => ({ id: `size-${i}`, label: `${(k.sizes.length === 2 ? ['Small', 'Wide'] : ['Small', 'Medium', 'Large'])[i]} size`, icon: LayoutGrid, apart: i === 0, run: () => grid.current?.resize(asked.id, w, k.own ? 1 : h) })),
    ...(k.own ? [] : [{ id: 'double', label: 'Duplicate', icon: Copy, apart: true, run: () => changePage((g) => ({ ...g, items: [...g.items, { ...asked, id: newId(), x: 0, y: Math.max(...g.items.map((i) => i.y + i.h)) }] })) }]),
    ...home.pages.filter((p) => p.id !== page.id && !(k.own && p.items.some((i) => i.kind === asked.kind))).slice(0, 4).map((p, i) => ({ id: `to-${p.icon}`, label: `Move to “${p.name}”`, icon: CornerUpRight, apart: i === 0 && Boolean(k.own), run: () => change((h) => ({ ...h, pages: h.pages.map((v) => (v.id === page.id ? { ...v, items: v.items.filter((x) => x.id !== asked.id) } : v.id === p.id ? { ...v, items: [...v.items, { ...asked, x: 0, y: Math.max(0, ...v.items.map((x) => x.y + x.h)) }] } : v)) })) })),
    { id: 'away', label: 'Take away', icon: Trash2, danger: true, apart: true, run: () => grid.current?.remove(asked.id) },
    { id: 'arrange', label: 'Customize Home', icon: SlidersHorizontal, apart: true, run: () => setEditing(true) },
  ] : [];

  /** A panel goes to the other side of the page when it would lie on the widget it has just brought, or is about. */
  const [left, setLeft] = useState<number | null>(null);
  const looking = useRef<() => void>(() => undefined);
  const clear = useCallback((id: string | null) => {
    looking.current();
    if (!id) return undefined;
    let off = false, was = '', looks = 0;
    const again = (ms: number) => window.setTimeout(() => requestAnimationFrame(look), ms);
    // Judged when both have come to rest: on a slow computer they are still on their way after any time that could be written here.
    const look = () => {
      if (off) return;
      const w = document.querySelector(`[data-widget="${id}"]`)?.getBoundingClientRect(), p = document.querySelector('.hs')?.getBoundingClientRect(), m = document.querySelector('main')?.getBoundingClientRect();
      const at = w && p ? [w.left, w.width, p.left].map(Math.round).join() : '';
      if ((!at || at !== was) && (looks += 1) < 60) { was = at; again(110); return; }
      if (!w || !p || !m || m.width < 860) return;
      const over = Math.min(w.right, p.right) - Math.max(w.left, p.left);
      if (over > w.width * 0.3) setLeft((l) => (l === null ? m.left + 16 : null));
    };
    again(still ? 40 : 240);
    return (looking.current = () => { off = true; });
  }, [still]);
  useEffect(() => clear(chosen?.id ?? null), [chosen?.id, clear]);
  useEffect(() => { if (!sheet) setLeft(null); }, [sheet]);

  return (
    <>
      <Backdrop look={look} />
      <div className="home" data-gap={look.gap} data-over={look.back ? (look.back === 'photo' && look.photo && look.photo.light * (1 - look.veil / 100) > 150 ? 'light' : 'dark') : undefined}>
        <Head says={look.greeting} editing={editing} onOrder={() => order(page.way)} onArrange={() => setEditing(!editing)} />
        <Pages pages={home.pages} at={page.id} editing={editing} onNew={() => { setSheet(null); window.setTimeout(() => grid.current?.organize('best'), 80); }} />
        {look.link && <IntakeBar onNavigate={go.onNavigate} />}
        <motion.div key={page.id} className="home-board" data-way={came.current.way} initial={still ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.2 }}>
          <HomeGrid page={page} editing={editing} chosen={chosen?.id ?? null} setEditing={setEditing} onEdit={edit} onMenu={(id, x, y) => setMenu({ id, x, y })} panel={block} go={go.onNavigate} notify={go.notify} api={grid} />
          {!page.items.length && (
            <div className="home-nothing" data-testid="home-nothing">
              <LayoutGrid size={30} />
              <strong>This page is empty</strong>
              <span>Clocks, weather, homework, your computer, your tools: put on it what you want to see.</span>
              <GlassButton variant="primary" onClick={() => { setEditing(true); setSheet('widgets'); }}>Add widgets</GlassButton>
            </div>
          )}
        </motion.div>
      </div>
      <PointMenu at={menu && asked ? menu : null} label={k?.label ?? 'Widget'} actions={actions} onClose={() => setMenu(null)} testId="widget-menu" />
      <SheetLeft.Provider value={left}>
      <AnimatePresence>
        {(editing || ordering) && <Bar key="bar" editing={editing} ordering={ordering} way={page.way} onWay={order} onOrder={() => (ordering ? setOrdering(false) : order(page.way))} onAdd={() => setSheet(sheet === 'widgets' ? null : 'widgets')} onPage={() => setSheet(sheet === 'page' ? null : 'page')} onDone={() => { setOrdering(false); setEditing(false); }} />}
        {sheet === 'widgets' && <Gallery key="widgets" on={page.items.map((i) => i.kind)} onAdd={(kind, box) => { clear(grid.current?.add(kind, box) ?? null); }} onTake={(kind, box, e) => grid.current?.take(kind, box, e)} onClose={() => setSheet(null)} />}
        {sheet === 'page' && <PageSheet key="page" page={page} notify={go.notify} onTidy={() => grid.current?.organize(homeNow().home ? pageNow(homeNow().home)!.way : 'best')} onClose={() => setSheet(null)} />}
        {chosen && kindOf(chosen.kind) && <Inspector key="one" w={chosen} notify={go.notify} onSize={(w, h) => grid.current?.resize(chosen.id, w, h)} onRemove={() => { grid.current?.remove(chosen.id); setSheet(null); }} onClose={() => setSheet(null)} />}
      </AnimatePresence>
      </SheetLeft.Provider>
    </>
  );
};

/**
 * Home: how this computer is doing, what NEXUS is working on, what is coming, and the shortest way into every tool.
 * What lies on it, where, and how it looks is yours (modules/home/); every number comes from the last reading.
 */
export const HomeDashboard: React.FC<Props> = ({ settings, onNavigate, onRefresh, notify }) => {
  const there = useOverview((o) => Boolean(o));
  const wrong = useOverview((_, why) => why);
  const home = useHomeStore((s) => s.home), lost = useHomeStore((s) => s.error), page = pageNow(home);

  // PC Analyzer draws the last two minutes of every core: Home sees them, too.
  useEffect(() => onOverview((o) => noteCores(Date.now(), o.system.cpu.per_core_usage_pct)), []);

  // The page above gives new functions at every drawing: the blocks keep the same ones, which always reach the newest.
  const now = useRef({ onNavigate, onRefresh, notify });
  now.current = { onNavigate, onRefresh, notify };
  const go = useMemo(
    () => ({
      onNavigate: (m: ModuleId) => now.current.onNavigate(m),
      onRefresh: () => now.current.onRefresh(),
      notify: (msg: string, tone?: 'success' | 'error' | 'info') => now.current.notify(msg, tone),
    }),
    []
  );
  const doing = useMemo<Props>(() => ({ ...go, settings }), [go, settings]);
  useEffect(() => {
    tellHome((m) => go.notify(m, 'error'));
    if (!homeNow().home) void loadHome();
  }, [go]);
  useEffect(() => {
    if (!page) return undefined;
    // As wide as the window: the column of the page is made in App.tsx, for every tool the same.
    document.documentElement.toggleAttribute('data-home-wide', lookOf(page).wide);
    return () => document.documentElement.removeAttribute('data-home-wide');
  }, [page]);

  if (!there || !page) {
    const why = wrong ?? lost;
    return (
      <div className="home" data-testid="home-loading">
        <header className="home-top" data-tone={why ? 'warn' : 'busy'}>
          <div>
            <h2 className="home-title">{greeting()}</h2>
            <p className="home-lead" role={why ? 'alert' : undefined}>{wrong ? `This computer cannot be read. ${wrong}` : lost ? `Home cannot be read. ${lost}` : 'Reading the sensors of this computer.'}</p>
          </div>
          <GlassButton variant="secondary" onClick={() => { onRefresh(); void loadHome(); }}>
            Try again
          </GlassButton>
        </header>
        <IntakeBar onNavigate={onNavigate} />
        {/* The panel tells the icons how much room they have: without it they lay on each other. */}
        <div className="hw-panel"><Launchpad vaultOpen={false} onNavigate={onNavigate} /></div>
      </div>
    );
  }

  return (
    <Doing.Provider value={doing}>
      <Look>
        <Board page={page} go={doing} />
      </Look>
    </Doing.Provider>
  );
};
