/** PC Analyzer, Health: checks of the computer with what to do about each. */
import React, { useCallback, useEffect, useState } from 'react';
import { ChevronRight, CircleAlert, CircleCheck, Lightbulb, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ModuleId, SystemDiagnosticFinding, SystemDiagnosticsReport } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { said } from '../files/JobList';
import { LANG } from '../../utils/lang';
import { programName } from '../../utils/hardware';
import { Vitals, type VitalsData } from './Vitals';

const ICON: Record<string, React.FC<{ className?: string }>> = { critical: CircleAlert, warning: TriangleAlert, advisory: Lightbulb, healthy: CircleCheck };

export const Health: React.FC<{
  onNavigate: (m: ModuleId) => void;
  onShow: (what: 'startup' | 'cpu' | 'ram') => void;
  onProgram: (name: string) => void;
}> = ({ onNavigate, onShow, onProgram }) => {
  const [report, setReport] = useState<SystemDiagnosticsReport | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [vitals, setVitals] = useState<VitalsData | null>(null);
  const look = useCallback(async () => {
    setBusy(true);
    try {
      setReport(await nexusRpc<SystemDiagnosticsReport>('analyzer_diagnostics'));
      setWrong(null);
      void nexusRpc<VitalsData>('analyzer_vitals').then(setVitals, () => undefined);
    } catch (e: unknown) {
      setWrong(said(e, 'The check did not finish.'));
    } finally {
      setBusy(false);
    }
  }, []);
  useEffect(() => void look(), [look]);

  const help = (f: SystemDiagnosticFinding): { label: string; run: () => void } | null => {
    if (f.severity === 'healthy') return null;
    if (f.id.startsWith('storage')) return { label: 'Open the System Cleaner', run: () => onNavigate('cleaner') };
    if (f.id.startsWith('stuck:')) return { label: 'See the program', run: () => onProgram(f.id.slice(6)) };
    if (f.id === 'startup') return { label: 'See the list', run: () => onShow('startup') };
    if (f.id === 'memory') return { label: 'See the programs', run: () => onShow('ram') };
    if (f.id === 'cpu_load') return { label: 'See the programs', run: () => onShow('cpu') };
    return null;
  };

  if (wrong) {
    return (
      <div className="nx-card md-empty">
        <h3>The check did not finish</h3>
        <p>{wrong}</p>
        <GlassButton variant="secondary" onClick={() => void look()}>
          Try again
        </GlassButton>
      </div>
    );
  }
  if (!report) return <div className="nx-card pc-waiting" aria-busy="true" />;
  const care = report.findings.filter((f) => f.severity !== 'healthy');
  const fine = report.findings.filter((f) => f.severity === 'healthy');
  const tone = report.critical_count ? 'critical' : report.warning_count ? 'warning' : report.advisory_count ? 'advisory' : 'healthy';
  const Face = ICON[tone];
  return (
    <div className="pc-health" data-testid="analyzer-diagnostics-panel">
      <section className="nx-card pc-verdict" data-tone={tone}>
        <span>
          <Face className="w-8 h-8" />
        </span>
        <div>
          <h3>{report.overall_status}</h3>
          <p>Looked at just now, at {new Date(report.generated_at).toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' })}.</p>
        </div>
        <GlassButton variant="secondary" size="sm" loading={busy} onClick={() => void look()} icon={<RefreshCw className="w-4 h-4" />}>
          Look again
        </GlassButton>
      </section>
      {care.length > 0 && (
        <ul className="pc-care">
          {care.map((f) => {
            const Icon = ICON[f.severity] ?? Lightbulb;
            const h = help(f);
            return (
              <li key={f.id} className="nx-card" data-tone={f.severity} data-testid={`finding-${f.id}`}>
                <Icon className="w-5 h-5" />
                <div>
                  <h4>{f.id.startsWith('stuck:') ? f.title.replace(f.id.slice(6), programName(f.id.slice(6))) : f.title}</h4>
                  {f.evidence && <p className="pc-evidence">{f.evidence}</p>}
                  <p>
                    {f.explanation} {f.recommendation}
                  </p>
                  {h && (
                    <button type="button" className="home-more" onClick={h.run}>
                      {h.label}
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <Vitals v={vitals} />
      <section className="nx-card pc-fine" aria-label="In order">
        <ul>
          {fine.map((f) => (
            <li key={f.id} data-testid={`finding-${f.id}`}>
              <CircleCheck className="w-[18px] h-[18px]" />
              <strong>{f.title}</strong>
              <span>{f.evidence}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
};
