import { useCard } from '../state/graphics';
import { noteCores } from './analyzer/coreLog';
import React, { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, SlidersHorizontal, Sparkles } from 'lucide-react';
import type { AppSettings, DashboardOverview, DashboardWidgetConfig, ModuleId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { GlassButton } from '../components/GlassUI';
import { useLaSettings } from '../livingArt/laSettings';
import { useActivity } from '../state/activity';
import { ActivityPanel } from './home/ActivityPanel';
import { IntakeBar } from './home/IntakeBar';
import { Launchpad } from './home/Launchpad';
import { LayoutEditor } from './home/LayoutEditor';
import { useHomeWidgets, Widgets } from './home/Widgets';
import { NexusCore } from './home/NexusCore';
import { PerformancePanel } from './home/PerformancePanel';
import { RecentShelf } from './home/RecentShelf';
import { VaultPanel } from './home/VaultPanel';
import type { MetricId } from './home/model';
import { greeting, insightOf, metricsOf } from './home/model';

interface Props {
  overview: DashboardOverview | null;
  settings: AppSettings;
  onNavigate: (mod: ModuleId) => void;
  onSettingsUpdated: (next: AppSettings) => void;
  onRefresh: () => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

/**
 * Home: how this computer is doing, what NEXUS is working on, and the shortest
 * way into every tool. Every number comes from the last reading.
 */
export const HomeDashboard: React.FC<Props> = ({
  overview,
  settings,
  onNavigate,
  onSettingsUpdated,
  onRefresh,
  notify,
}) => {
  const [la] = useLaSettings();
  const { items } = useActivity();
  const [focus, setFocus] = useState<MetricId | null>('cpu');
  const [pointed, setPointed] = useState<MetricId | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<DashboardWidgetConfig[]>(settings.dashboard_widgets);

  const widgets = useHomeWidgets(notify);

  const { s: system, card, choose } = useCard(overview?.system);
  // PC Analyzer draws the last two minutes of every core: Home sees them, too.
  useEffect(() => {
    if (system) noteCores(Date.now(), system.cpu.per_core_usage_pct);
  }, [system]);
  const metrics = useMemo(() => (system ? metricsOf(system) : []), [system]);
  const insight = useMemo(() => (overview ? insightOf(overview, items) : null), [overview, items]);

  if (!overview || !insight || !system) {
    return (
      <div className="home" data-testid="home-loading">
        <header className="home-top">
          <div>
            <h2 className="home-title">{greeting()}</h2>
            <p className="home-lead">Reading the sensors of this computer.</p>
          </div>
          <GlassButton variant="secondary" onClick={onRefresh}>
            Try again
          </GlassButton>
        </header>
        <IntakeBar onNavigate={onNavigate} />
        <Launchpad vaultOpen={false} onNavigate={onNavigate} />
      </div>
    );
  }

  const { downloads, vault, recent_files } = overview;

  const pick = (id: MetricId) => setFocus((cur) => (cur === id ? null : id));
  const shown = [...settings.dashboard_widgets].filter((w) => w.visible).sort((a, b) => a.order - b.order);

  const render = (id: string): React.ReactNode => {
    switch (id) {
      case 'telemetry':
        return (
          <PerformancePanel
            key={id}
            system={system}
            metrics={metrics}
            focus={focus}
            pointed={pointed}
            onFocus={pick}
            card={card}
            onCard={choose}
            onPoint={setPointed}
            onNavigate={onNavigate}
          />
        );
      case 'downloads':
        return (
          <ActivityPanel
            key={id}
            rx={system.total_rx_bps}
            tx={system.total_tx_bps}
            completed={downloads.completed_count}
            onNavigate={onNavigate}
            notify={notify}
          />
        );
      case 'vault':
        return (
          <VaultPanel
            key={id}
            vault={vault}
            onNavigate={onNavigate}
            onLock={() => {
              nexusRpc('vault_lock')
                .then(() => {
                  onRefresh();
                  notify('The vault is locked.', 'success');
                })
                .catch((e: unknown) =>
                  notify(e instanceof Error ? e.message : 'The vault could not be locked.', 'error')
                );
            }}
          />
        );
      case 'quick_launch':
        return <Launchpad key={id} vaultOpen={vault.unlocked} onNavigate={onNavigate} />;
      case 'recent_files':
        return <RecentShelf key={id} files={recent_files} onNavigate={onNavigate} notify={notify} />;
      default:
        return null;
    }
  };

  // Two small neighbours share a row; the first block stands beside the core.
  const blocks: React.ReactNode[] = [];
  for (let i = 0; i < shown.length; i += 1) {
    const pair = [shown[i].id, shown[i + 1]?.id].sort().join();
    if (pair === 'downloads,vault' && i > 0) {
      blocks.push(
        <div key="pair" className="home-pair">
          {render(shown[i].id)}
          {render(shown[i + 1].id)}
        </div>
      );
      i += 1;
    } else blocks.push(render(shown[i].id));
  }

  return (
    <div className="home">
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
          <GlassButton variant="ghost" testId="home-widgets-btn" onClick={() => widgets.setGallery(true)}>
            <LayoutGrid className="w-4 h-4" /> Widgets
          </GlassButton>
          <GlassButton
            variant="ghost"
            testId="customize-dashboard-btn"
            onClick={() => {
              setDraft([...settings.dashboard_widgets].sort((a, b) => a.order - b.order));
              setEditing(true);
            }}
          >
            <SlidersHorizontal className="w-4 h-4" /> Arrange
          </GlassButton>
        </div>
      </header>

      <IntakeBar onNavigate={onNavigate} />
      <Widgets api={widgets} onNavigate={onNavigate} />

      {/* r42: the artwork on one side, the first block on the other. Settings,
          Placement exchanges the two sides. */}
      <div
        className={`home-duo la-side-${la.side}${blocks.length === 0 ? ' home-duo-solo' : ''}`}
        data-testid="home-duo-row"
        data-la-side={la.side}
      >
        <div className="home-duo-art" data-testid="home-duo-art" data-size={la.size}>
          <NexusCore
            metrics={metrics}
            settings={settings}
            artOn={la.enabled}
            specs={system.specs}
            focus={pointed}
            onPoint={setPointed}
            onPick={(id) => setFocus(id)}
          />
        </div>
        {blocks.length > 0 && (
          <div className="home-duo-widgets" data-testid="home-duo-widgets">
            {blocks[0]}
          </div>
        )}
      </div>

      {blocks.slice(1)}

      <LayoutEditor
        open={editing}
        draft={draft}
        onDraft={setDraft}
        onClose={() => setEditing(false)}
        onSave={() => {
          nexusRpc<AppSettings>('settings_save', { ...settings, dashboard_widgets: draft })
            .then((saved) => {
              onSettingsUpdated(saved);
              setEditing(false);
              notify('Home is arranged.', 'success');
            })
            .catch((e: unknown) => notify(e instanceof Error ? e.message : 'The layout could not be saved.', 'error'));
        }}
      />
    </div>
  );
};
