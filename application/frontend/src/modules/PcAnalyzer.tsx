/** PC Analyzer page: overview, details, startup programs, health and speed test. Parts in modules/analyzer/. */
import React, { useEffect, useRef, useState } from 'react';
import { PageHead } from '../components/PageHead';
import { FileCode2, FileJson } from 'lucide-react';
import type { DnaReportExportResult, FullSystemSnapshot, ModuleId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { ActionMenu } from '../components/ActionMenu';
import { GlassButton, SegmentedGlassBar } from '../components/GlassUI';
import type { PartId } from './analyzer/Board';
import { useCard } from '../state/graphics';
import { noteCores } from './analyzer/coreLog';
import { Details } from './analyzer/Details';
import { Health } from './analyzer/Health';
import { Live } from './analyzer/Live';
import { Overview } from './analyzer/Overview';
import { ProgramSheet } from './analyzer/ProgramSheet';
import { Speed } from './analyzer/Speed';
import { Startup } from './analyzer/Startup';
import { said, type Notify } from './files/JobList';
import { useHandoff } from '../utils/handoff';

type Tab = 'overview' | 'live' | 'details' | 'startup' | 'speed' | 'health';
const EVERY_MS = 1500;

/** A new reading every one and a half seconds, while somebody can see it. */
function useReadings(first: FullSystemSnapshot | null) {
  const [snap, setSnap] = useState<FullSystemSnapshot | null>(first);
  const [wrong, setWrong] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    let timer = 0;
    let gone = false;
    let asking = false;
    const ask = async () => {
      if (asking || gone || document.hidden) return;
      asking = true;
      try {
        const s = await nexusRpc<FullSystemSnapshot>('analyzer_snapshot');
        if (gone) return;
        noteCores(Date.now(), s.cpu.per_core_usage_pct);
        setSnap(s);
        setWrong(null);
      } catch (e: unknown) {
        if (!gone) setWrong(said(e, 'The computer gave no readings.'));
      } finally {
        asking = false;
        window.clearTimeout(timer);
        if (!gone) timer = window.setTimeout(() => void ask(), EVERY_MS);
      }
    };
    const seen = () => void ask();
    document.addEventListener('visibilitychange', seen);
    void ask();
    return () => {
      gone = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [again]);
  return { snap, wrong, retry: () => setAgain((n) => n + 1) };
}

export const PcAnalyzer: React.FC<{
  fallbackSummary: FullSystemSnapshot | null;
  notify: Notify;
  onNavigate: (m: ModuleId) => void;
}> = ({ fallbackSummary, notify, onNavigate }) => {
  const [tab, setTab] = useState<Tab>('overview');
  const [part, setPart] = useState<PartId>('cpu');
  const [what, setWhat] = useState<'computer' | 'internet'>('computer'), [program, setProgram] = useState<string | null>(null);
  // From the search or another page: straight to the test of the line, or to any part.
  useHandoff('analyzer', (h) => {
    if (h.intent === 'internet') { setTab('speed'); setWhat('internet'); } else if (h.intent && ['overview', 'live', 'details', 'startup', 'speed', 'health'].includes(h.intent)) setTab(h.intent as Tab);
  });
  const { snap: raw, wrong, retry } = useReadings(fallbackSummary);
  const { s: snap, card, choose } = useCard(raw);
  const saving = useRef(false);

  const save = async (format: 'html' | 'json') => {
    if (saving.current) return;
    saving.current = true;
    // Asking Windows about every part can take some seconds, and the menu has gone.
    const slow = window.setTimeout(() => notify('Writing down what is inside', 'info'), 600);
    try {
      const r = await nexusRpc<DnaReportExportResult>('analyzer_export_dna_report', { format, show: true });
      notify(`Saved as ${r.filename}`, 'success');
    } catch (e: unknown) {
      notify(said(e, 'The report could not be saved.'), 'error');
    } finally {
      window.clearTimeout(slow);
      saving.current = false;
    }
  };

  return (
    <div className="pc" data-testid="pc-analyzer-module">
      <PageHead id="analyzer" note="What is inside, and how it is doing">
        <div className="flex items-center gap-1 min-w-0">
          <SegmentedGlassBar<Tab>
            layoutId="analyzer-tabs"
            size="sm"
            ariaLabel="View"
            value={tab}
            onChange={setTab}
            options={[
              { id: 'overview', label: 'Overview', testId: 'analyzer-tab-overview' },
              { id: 'live', label: 'Live', testId: 'analyzer-tab-live' },
              { id: 'details', label: 'Details', testId: 'analyzer-tab-details' },
              { id: 'startup', label: 'Start-up', testId: 'analyzer-tab-startup' },
              { id: 'speed', label: 'Speed', testId: 'analyzer-tab-performance-lab' },
              { id: 'health', label: 'Health', testId: 'analyzer-tab-diagnostics' },
            ]}
          />
          <ActionMenu
            label="More"
            testId="analyzer-menu"
            actions={[
              { id: 'html', label: 'Save a report to read', icon: FileCode2, run: () => void save('html') },
              { id: 'json', label: 'Save the readings as data', icon: FileJson, run: () => void save('json') },
            ]}
          />
        </div>
      </PageHead>

      {tab === 'startup' ? (
        <Startup notify={notify} windows={snap?.specs.os_name === 'Windows'} />
      ) : tab === 'speed' ? (
        <Speed notify={notify} snap={snap} what={what} onWhat={setWhat} />
      ) : tab === 'health' ? (
        <Health
          onNavigate={onNavigate}
          onProgram={setProgram}
          onShow={(w) => {
            if (w === 'startup') setTab('startup');
            else {
              setPart(w);
              setTab('overview');
            }
          }}
        />
      ) : snap ? (
        tab === 'details' ? (
          <Details s={snap} notify={notify} />
        ) : tab === 'live' ? (
          <Live s={snap} onProgram={setProgram} />
        ) : (
          <Overview s={snap} part={part} onPart={setPart} card={card} onCard={choose} onNavigate={onNavigate} onDetails={() => setTab('details')} onProgram={setProgram} />
        )
      ) : wrong ? (
        <div className="nx-card md-empty">
          <h3>No readings</h3>
          <p>{wrong}</p>
          <GlassButton variant="secondary" onClick={retry}>
            Try again
          </GlassButton>
        </div>
      ) : (
        <div className="nx-card pc-waiting" aria-busy="true" />
      )}
      <ProgramSheet name={program} now={raw?.top_processes.find((p) => p.name === program) ?? null} notify={notify} onClose={() => setProgram(null)} />
    </div>
  );
};
