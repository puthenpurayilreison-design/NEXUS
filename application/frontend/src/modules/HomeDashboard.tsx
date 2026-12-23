import { useCard } from '../state/graphics';
import { noteCores } from './analyzer/coreLog';
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { AppSettings, ModuleId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { GlassButton } from '../components/GlassUI';
import { useLaSettings } from '../livingArt/laSettings';
import { useActivity } from '../state/activity';
import { onOverview, useOverview } from '../state/overview';
import { ActivityPanel } from './home/ActivityPanel';
import { IntakeBar } from './home/IntakeBar';
import { Launchpad } from './home/Launchpad';
import { HomeGrid, useHome } from './home/Widgets';
import type { PanelKind } from './count/model';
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
  const { s: system, card, choose } = useCard(useOverview((o) => o?.system ?? null));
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

const BLOCKS: Partial<Record<PanelKind, React.ReactElement>> = {
  art: <ArtBlock />,
  telemetry: <TelemetryBlock />,
  downloads: <ActivityBlock />,
  vault: <VaultBlock />,
  quick_launch: <PagesBlock />,
  recent_files: <RecentBlock />,
};
const block = (id: PanelKind): React.ReactNode => BLOCKS[id] ?? null;

/** What there is to say about this computer now, and what can be done with Home. */
const Head: React.FC<{ editing: boolean; onGallery: () => void; onArrange: () => void }> = ({ editing, onGallery, onArrange }) => {
  const { onNavigate } = useShared();
  const { items } = useActivity();
  const insight = useOverview(useCallback((o) => (o ? insightOf(o, items) : null), [items]));
  if (!insight) return null;
  return (
    <header className="home-top" data-tone={insight.tone}>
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
      <div className="home-do">
        <GlassButton variant="secondary" testId="home-launch-cleaner-btn" onClick={() => onNavigate('cleaner')}>
          <Sparkles className="w-4 h-4" /> Clean up
        </GlassButton>
        <GlassButton variant="ghost" testId="home-widgets-btn" onClick={onGallery}>
          <LayoutGrid className="w-4 h-4" /> Widgets
        </GlassButton>
        <GlassButton variant="ghost" testId="customize-dashboard-btn" onClick={onArrange}>
          <SlidersHorizontal className="w-4 h-4" /> <span className="home-two" data-second={editing || undefined}><span aria-hidden={editing}>Arrange</span><span aria-hidden={!editing}>Done</span></span>
        </GlassButton>
      </div>
    </header>
  );
};

/**
 * Home: how this computer is doing, what NEXUS is working on, and the shortest
 * way into every tool. Every number comes from the last reading.
 */
export const HomeDashboard: React.FC<Props> = ({ settings, onNavigate, onRefresh, notify }) => {
  const [la] = useLaSettings();
  const home = useHome(notify, settings.dashboard_widgets, la.side === 'left');
  const there = useOverview((o) => Boolean(o));
  const wrong = useOverview((_, why) => why);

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

  if (!there) {
    return (
      <div className="home" data-testid="home-loading">
        <header className="home-top" data-tone={wrong ? 'warn' : 'busy'}>
          <div>
            <h2 className="home-title">{greeting()}</h2>
            <p className="home-lead" role={wrong ? 'alert' : undefined}>{wrong ? `This computer cannot be read. ${wrong}` : 'Reading the sensors of this computer.'}</p>
          </div>
          <GlassButton variant="secondary" onClick={onRefresh}>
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
      <div className="home">
        <Head editing={home.editing} onGallery={() => home.setGallery(true)} onArrange={() => home.setEditing(!home.editing)} />
        <IntakeBar onNavigate={go.onNavigate} />
        <HomeGrid api={home} panel={block} onNavigate={go.onNavigate} />
      </div>
      </Look>
    </Doing.Provider>
  );
};
