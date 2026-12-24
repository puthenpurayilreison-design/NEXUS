import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Cpu, HardDrive, MemoryStick, Monitor, Play, Trash2 } from 'lucide-react';
import type { BenchmarkRunRecord, GpuBenchmarkResult } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { AnimatedNumber } from '../../components/motionKit';
import { said, type Notify } from '../files/JobList';
import { measureGpu } from './gpuTest';
import { LANG } from '../../utils/lang';
import { SegmentedGlassBar } from '../../components/GlassUI';
import type { FullSystemSnapshot } from '../../types/nexus';
import { Internet } from './Internet';

type Stage = 'cpu' | 'memory' | 'storage' | 'gpu';
const STAGES: { id: Stage; label: string; icon: React.FC<{ className?: string }> }[] = [
  { id: 'cpu', label: 'Processor', icon: Cpu },
  { id: 'memory', label: 'Memory', icon: MemoryStick },
  { id: 'storage', label: 'Drive', icon: HardDrive },
  { id: 'gpu', label: 'Graphics', icon: Monitor },
];

interface Measure {
  id: string;
  stage: Stage;
  label: string;
  hint?: string;
  unit: string;
  of: (r: BenchmarkRunRecord) => number | null | undefined;
  digits?: number;
  /** The smaller, the better. */
  less?: boolean;
}
const MEASURES: Measure[] = [
  { id: 'one', stage: 'cpu', label: 'One core', hint: 'Counts for most everyday programs', unit: 'points', of: (r) => r.cpu?.single_thread_mops },
  { id: 'all', stage: 'cpu', label: 'All cores', hint: 'Counts for video, games and large files', unit: 'points', of: (r) => r.cpu?.multi_thread_mops },
  { id: 'copy', stage: 'memory', label: 'Copying', unit: 'GB/s', digits: 1, of: (r) => r.memory?.sequential_gb_per_sec },
  { id: 'wait', stage: 'memory', label: 'Until it answers', hint: 'Less is better', unit: 'ns', digits: 1, less: true, of: (r) => r.memory?.random_latency_ns },
  { id: 'read', stage: 'storage', label: 'Reading', unit: 'MB/s', of: (r) => r.storage?.seq_read_mb_per_sec || null },
  { id: 'write', stage: 'storage', label: 'Writing', unit: 'MB/s', of: (r) => r.storage?.seq_write_mb_per_sec },
  { id: 'small', stage: 'storage', label: 'Small pieces', hint: 'Counts for starting programs', unit: 'per second', of: (r) => r.storage?.random_4k_iops || null },
  { id: 'draw', stage: 'gpu', label: 'Drawing', unit: 'points', of: (r) => r.gpu?.shader_mpixels_per_sec },
];

const when = (iso: string) => new Date(iso).toLocaleString(LANG, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** The value as a bar from zero, with a mark for every other run. */
const Line: React.FC<{ m: Measure; run: BenchmarkRunRecord; others: BenchmarkRunRecord[] }> = ({ m, run, others }) => {
  const value = m.of(run);
  if (value === null || value === undefined) return null;
  const marks = others.map((r) => ({ id: r.id, v: m.of(r) ?? 0 })).filter((x) => x.v > 0);
  const top = Math.max(value, ...marks.map((x) => x.v)) * 1.04;
  const before = others.find((r) => r.created_at < run.created_at && (m.of(r) ?? 0) > 0);
  const change = before ? ((value - (m.of(before) as number)) / (m.of(before) as number)) * 100 : null;
  const same = change !== null && Math.abs(change) < 3;
  const good = change !== null && (m.less ? change < 0 : change > 0);
  return (
    <li data-testid={`speed-${m.id}`}>
      <span className="pc-measure">
        <strong>{m.label}</strong>
        {m.hint && <small>{m.hint}</small>}
      </span>
      <span className="pc-scale" aria-hidden="true">
        <b style={{ transform: `scaleX(${value / top})` }} />
        {marks.map((x) => (
          <i key={x.id} style={{ left: `${(x.v / top) * 100}%` }} />
        ))}
      </span>
      <span className="pc-result">
        <AnimatedNumber value={value} format={(v) => v.toLocaleString(LANG, { maximumFractionDigits: m.digits ?? 0, minimumFractionDigits: m.digits ?? 0 })} />
        <small>{m.unit}</small>
      </span>
      <em data-tone={change === null || same ? undefined : good ? 'good' : 'less'}>
        {change === null ? '' : same ? 'as before' : `${Math.abs(change).toFixed(0)}% ${m.less ? (change < 0 ? 'quicker' : 'slower') : change > 0 ? 'more' : 'less'}`}
      </em>
    </li>
  );
};

type What = 'computer' | 'internet';
/** Two things are fast or slow: the computer, and the line it hangs on. */
export const Speed: React.FC<{ notify: Notify; snap: FullSystemSnapshot | null; what: What; onWhat: (w: What) => void }> = ({ notify, snap, what, onWhat }) => (
  <div className="pc-speed">
    <SegmentedGlassBar<What> layoutId="analyzer-speed-what" size="sm" ariaLabel="What to test" value={what} onChange={onWhat} options={[{ id: 'computer', label: 'This computer', testId: 'speed-computer' }, { id: 'internet', label: 'Internet', testId: 'speed-internet' }]} />
    {what === 'internet' ? <Internet notify={notify} snap={snap} /> : <Computer notify={notify} />}
  </div>
);

const Computer: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [runs, setRuns] = useState<BenchmarkRunRecord[] | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [stage, setStage] = useState<Stage | null>(null);

  const load = useCallback(async () => {
    try {
      setRuns(await nexusRpc<BenchmarkRunRecord[]>('analyzer_list_benchmarks'));
    } catch (e: unknown) {
      setRuns([]);
      notify(said(e, 'Earlier results could not be read.'), 'error');
    }
  }, [notify]);
  useEffect(() => void load(), [load]);

  const start = async () => {
    let gpu: GpuBenchmarkResult | null = null;
    let asking = 0;
    try {
      // Graphics first: a busy processor would slow the drawing down.
      setStage('gpu');
      await new Promise((r) => window.setTimeout(r, 60));
      gpu = await measureGpu();
      setStage('cpu');
      asking = window.setInterval(() => {
        void nexusRpc<{ phase: Stage | '' }>('analyzer_benchmark_phase').then((p) => p.phase && setStage((s) => (s ? (p.phase as Stage) : s)), () => undefined);
      }, 250);
      const run = await nexusRpc<BenchmarkRunRecord>('analyzer_run_benchmark', { suite_mode: 'full', gpu_result: gpu });
      setRuns((r) => [run, ...(r ?? [])]);
      setShown(run.id);
    } catch (e: unknown) {
      notify(said(e, 'The test stopped.'), 'error');
    } finally {
      window.clearInterval(asking);
      setStage(null);
    }
  };
  const remove = async (id: string) => {
    try {
      await nexusRpc('analyzer_delete_benchmark', { id });
      setRuns((r) => (r ?? []).filter((x) => x.id !== id));
      setShown((s) => (s === id ? null : s));
    } catch (e: unknown) {
      notify(said(e, 'It could not be removed.'), 'error');
    }
  };

  const run = useMemo(() => runs?.find((r) => r.id === shown) ?? runs?.[0] ?? null, [runs, shown]);
  const others = useMemo(() => (runs ?? []).filter((r) => r.id !== run?.id), [runs, run]);
  // The order in which the test goes through the parts.
  const order: Stage[] = ['gpu', 'cpu', 'memory', 'storage'];
  if (!runs) return <div className="nx-card pc-waiting" aria-busy="true" />;
  return (
    <div className="pc-speed" data-testid="analyzer-speed">
      <section className="nx-card pc-run" data-running={stage !== null}>
        <div>
          <h3>{stage ? `Testing the ${STAGES.find((s) => s.id === stage)?.label.toLowerCase()}` : run ? `Result of ${when(run.created_at)}` : 'How fast is this computer?'}</h3>
          <p>
            {stage
              ? 'This takes about ten seconds. Leave the computer alone for that long, so nothing else counts.'
              : run
                ? 'The marks are your other runs. Compare these numbers with each other, not with other programs, which count differently.'
                : 'A test of about ten seconds works out, copies, saves and draws. It writes one file of at most 256 MB and removes it again.'}
          </p>
        </div>
        <ol className="pc-stages" aria-label="Parts of the test">
          {order.map((id) => {
            const s = STAGES.find((x) => x.id === id) as (typeof STAGES)[number];
            const at = stage ? order.indexOf(stage) : -1;
            const state = at < 0 ? 'idle' : order.indexOf(id) < at ? 'done' : order.indexOf(id) === at ? 'now' : 'next';
            return (
              <li key={id} data-state={state}>
                <span>{state === 'done' ? <Check className="w-5 h-5" /> : <s.icon className="w-5 h-5" />}</span>
                {s.label}
              </li>
            );
          })}
        </ol>
        <GlassButton variant="primary" onClick={() => void start()} loading={stage !== null} testId="run-full-benchmark-btn" icon={<Play className="w-4 h-4" />}>
          {stage ? 'Testing' : run ? 'Test again' : 'Start the test'}
        </GlassButton>
      </section>

      {run && (
        <section className="nx-card pc-results" aria-label="Results" aria-busy={stage !== null}>
          {STAGES.map((s) => {
            const list = MEASURES.filter((m) => m.stage === s.id && typeof m.of(run) === 'number');
            if (!list.length && !(s.id === 'gpu' && run.gpu)) return null;
            return (
              <div key={s.id} style={{ ['--c' as string]: `var(--viz-${{ cpu: 'cpu', memory: 'ram', storage: 'disk', gpu: 'gpu' }[s.id]})` }}>
                <h4>
                  <s.icon className="w-[18px] h-[18px]" />
                  {s.label}
                </h4>
                <ul>
                  {list.map((m) => (
                    <Line key={m.id} m={m} run={run} others={others} />
                  ))}
                </ul>
                {s.id === 'gpu' && run.gpu?.note && <p className="pc-quiet">{run.gpu.note}</p>}
              </div>
            );
          })}
        </section>
      )}

      {runs.length > 1 && (
        <section className="nx-card pc-runs" aria-label="All runs">
          <h3>All runs</h3>
          <ul>
            {runs.map((r) => (
              <li key={r.id}>
                <button type="button" aria-pressed={r.id === run?.id} onClick={() => setShown(r.id)}>
                  <strong>{when(r.created_at)}</strong>
                  <small>{r.cpu ? `${Math.round(r.cpu.multi_thread_mops).toLocaleString(LANG)} points with all cores` : ''}</small>
                </button>
                <button type="button" className="nx-icon-btn" aria-label={`Remove the run of ${when(r.created_at)}`} title="Remove this run" onClick={() => void remove(r.id)}>
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
};
