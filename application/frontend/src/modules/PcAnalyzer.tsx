import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  BatteryCharging,
  CheckCircle2,
  CircuitBoard,
  Cpu,
  Download,
  FileCode2,
  FileJson,
  Flame,
  FolderSearch,
  Gauge,
  HardDrive,
  Info,
  Laptop,
  Loader2,
  MemoryStick,
  MonitorSpeaker,
  Network,
  Play,
  Power,
  RefreshCw,
  Sparkles,
  Stethoscope,
  Trash2,
} from 'lucide-react';
import {
  BenchmarkRunRecord,
  DnaReportExportResult,
  FullSystemSnapshot,
  GpuBenchmarkResult,
  StartupAppEntry,
  StorageAnalysisReport,
  SystemDiagnosticsReport,
} from '../types/nexus';
import {
  formatBytes,
  formatDuration,
  formatSpeed,
  nexusRpc,
  triggerTextBlobDownload,
} from '../api/client';
import {
  AnimatedTabViewport,
  ConfirmDialog,
  EmptyStatePanel,
  ExpandableGlassPanel,
  GlassButton,
  GlassCard,
  MultiSeriesTelemetryChart,
  RadialGaugeRing,
  SectionHeader,
  SegmentedGlassBar,
  SegmentedOption,
  SpecRow,
  StatusBadge,
  TelemetryCard,
  TelemetryTimeRange,
} from '../components/GlassUI';

interface Props {
  fallbackSummary: FullSystemSnapshot | null;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}

type AnalyzerCategoryId =
  | 'overview'
  | 'processor'
  | 'graphics'
  | 'memory'
  | 'storage'
  | 'motherboard'
  | 'network'
  | 'os'
  | 'performance-lab'
  | 'diagnostics';

const ADVANCED_TABS: SegmentedOption<Exclude<AnalyzerCategoryId, 'overview'>>[] = [
  { id: 'processor', label: 'Processor', testId: 'analyzer-tab-processor' },
  { id: 'graphics', label: 'Graphics', testId: 'analyzer-tab-graphics' },
  { id: 'memory', label: 'Memory', testId: 'analyzer-tab-memory' },
  { id: 'storage', label: 'Storage', testId: 'analyzer-tab-storage' },
  { id: 'motherboard', label: 'Motherboard', testId: 'analyzer-tab-motherboard' },
  { id: 'network', label: 'Network', testId: 'analyzer-tab-network' },
  { id: 'os', label: 'OS & Startup', testId: 'analyzer-tab-os' },
  { id: 'performance-lab', label: 'Performance Lab', testId: 'analyzer-tab-performance-lab' },
  { id: 'diagnostics', label: 'Diagnostics', testId: 'analyzer-tab-diagnostics' },
];

/**
 * Probes real WebGL2 offscreen fragment shader throughput when supported by the runtime GPU/GL context.
 * Never fabricates scores: transparently flags software rasterizers (SwiftShader/llvmpipe) or unavailable contexts.
 */
async function measureWebGlGpuBenchmark(): Promise<GpuBenchmarkResult> {
  if (typeof document === 'undefined') {
    return {
      supported: false,
      renderer: null,
      vendor: null,
      is_software_rasterizer: false,
      shader_mpixels_per_sec: null,
      duration_ms: null,
      note: 'DOM canvas unavailable in headless context.',
    };
  }

  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const gl = canvas.getContext('webgl2', {
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'high-performance',
  });

  if (!gl) {
    canvas.width = 0;
    canvas.height = 0;
    return {
      supported: false,
      renderer: null,
      vendor: null,
      is_software_rasterizer: false,
      shader_mpixels_per_sec: null,
      duration_ms: null,
      note: 'WebGL2 compute context is not available on this host.',
    };
  }

  let vs: WebGLShader | null = null;
  let fs: WebGLShader | null = null;
  let prog: WebGLProgram | null = null;
  let buf: WebGLBuffer | null = null;

  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = dbg
      ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '')
      : String(gl.getParameter(gl.RENDERER) || '');
    const vendor = dbg
      ? String(gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) || '')
      : String(gl.getParameter(gl.VENDOR) || '');
    const lowerRenderer = renderer.toLowerCase();
    const isSoftware =
      lowerRenderer.includes('swiftshader') ||
      lowerRenderer.includes('llvmpipe') ||
      lowerRenderer.includes('software') ||
      lowerRenderer.includes('basic render');

    const vsSrc = `#version 300 es
      in vec2 a_pos;
      out vec2 v_uv;
      void main() {
        v_uv = a_pos * 0.5 + 0.5;
        gl_Position = vec4(a_pos, 0.0, 1.0);
      }`;
    const fsSrc = `#version 300 es
      precision highp float;
      in vec2 v_uv;
      uniform float u_seed;
      out vec4 outColor;
      void main() {
        vec2 c = (v_uv - 0.5) * 2.6 + vec2(-0.45, u_seed * 0.001);
        vec2 z = c;
        float acc = 0.0;
        for (int i = 0; i < 96; i++) {
          z = vec2(z.x * z.x - z.y * z.y, 2.0 * z.x * z.y) + c * 0.35;
          acc += sin(z.x + float(i) * 0.05) * cos(z.y);
        }
        outColor = vec4(fract(acc * 0.13), fract(z.x), fract(z.y), 1.0);
      }`;

    const compileShader = (type: number, src: string) => {
      const sh = gl.createShader(type);
      if (!sh) return null;
      gl.shaderSource(sh, src);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
        gl.deleteShader(sh);
        return null;
      }
      return sh;
    };

    vs = compileShader(gl.VERTEX_SHADER, vsSrc);
    fs = compileShader(gl.FRAGMENT_SHADER, fsSrc);
    prog = gl.createProgram();
    if (!vs || !fs || !prog) {
      return {
        supported: false,
        renderer: renderer || null,
        vendor: vendor || null,
        is_software_rasterizer: isSoftware,
        shader_mpixels_per_sec: null,
        duration_ms: null,
        note: 'Shader compilation unsupported on current GL driver.',
      };
    }

    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.useProgram(prog);

    buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(
      gl.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]),
      gl.STATIC_DRAW
    );
    const loc = gl.getAttribLocation(prog, 'a_pos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const seedLoc = gl.getUniformLocation(prog, 'u_seed');

    // Warm-up pass + sync barrier
    gl.uniform1f(seedLoc, 1.0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    const pixel = new Uint8Array(4);
    gl.readPixels(256, 256, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);

    const t0 = performance.now();
    let frames = 0;
    while (performance.now() - t0 < 140 && frames < 240) {
      gl.uniform1f(seedLoc, frames + 2.0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      frames += 1;
    }
    gl.finish();
    gl.readPixels(128, 128, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const elapsedMs = Math.max(1, performance.now() - t0);
    const totalPixels = frames * 512 * 512;
    const mpixPerSec =
      Math.round(((totalPixels / 1_000_000) / (elapsedMs / 1000)) * 10) / 10;

    return {
      supported: true,
      renderer: renderer || 'WebGL2 Graphics Pipeline',
      vendor: vendor || null,
      is_software_rasterizer: isSoftware,
      shader_mpixels_per_sec: mpixPerSec,
      duration_ms: Math.round(elapsedMs),
      note: isSoftware
        ? 'Measured via WebGL2 (Software Rasterizer detected — no hardware GPU acceleration active).'
        : 'Measured via hardware-accelerated WebGL2 fragment compute pipeline (96-iter FMA/trig shader).',
    };
  } catch {
    return {
      supported: false,
      renderer: null,
      vendor: null,
      is_software_rasterizer: false,
      shader_mpixels_per_sec: null,
      duration_ms: null,
      note: 'WebGL2 benchmark interrupted or unsupported by driver.',
    };
  } finally {
    if (buf) gl.deleteBuffer(buf);
    if (prog) gl.deleteProgram(prog);
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    canvas.width = 0;
    canvas.height = 0;
  }
}

function formatCacheKb(kb: number | null | undefined): string | null {
  if (kb === null || kb === undefined || kb <= 0) return null;
  if (kb >= 1024) return `${(kb / 1024).toFixed(kb % 1024 === 0 ? 0 : 1)} MB`;
  return `${kb} KB`;
}

function deltaBadge(
  beforeVal: number | null | undefined,
  afterVal: number | null | undefined,
  lowerIsBetter = false
) {
  if (
    beforeVal === null ||
    beforeVal === undefined ||
    afterVal === null ||
    afterVal === undefined ||
    beforeVal <= 0
  ) {
    return <StatusBadge label="—" tone="neutral" />;
  }
  const rawPct = ((afterVal - beforeVal) / beforeVal) * 100;
  const improved = lowerIsBetter ? rawPct < -0.5 : rawPct > 0.5;
  const regressed = lowerIsBetter ? rawPct > 0.5 : rawPct < -0.5;
  const sign = rawPct > 0 ? '+' : '';
  return (
    <StatusBadge
      label={`${sign}${rawPct.toFixed(1)}%`}
      tone={improved ? 'success' : regressed ? 'warning' : 'neutral'}
    />
  );
}

export const PcAnalyzer: React.FC<Props> = ({ fallbackSummary, notify }) => {
  const [category, setCategory] = useState<AnalyzerCategoryId>('overview');
  const [snap, setSnap] = useState<FullSystemSnapshot | null>(fallbackSummary);
  const [chartRange, setChartRange] = useState<TelemetryTimeRange>('1m');

  // Startup apps state
  const [startupApps, setStartupApps] = useState<StartupAppEntry[]>([]);
  const [pendingToggle, setPendingToggle] = useState<{
    entry: StartupAppEntry;
    nextEnabled: boolean;
  } | null>(null);

  // Directory space analyzer state
  const [scanPath, setScanPath] = useState('');
  const [scanning, setScanning] = useState(false);
  const [storageReport, setStorageReport] = useState<StorageAnalysisReport | null>(null);

  // Performance Lab state
  const [benchmarks, setBenchmarks] = useState<BenchmarkRunRecord[]>([]);
  const [benchBusy, setBenchBusy] = useState<string | null>(null);
  const [compareBeforeId, setCompareBeforeId] = useState<string>('');
  const [compareAfterId, setCompareAfterId] = useState<string>('');

  // System Intelligence Diagnostics & PC DNA state
  const [diagnostics, setDiagnostics] = useState<SystemDiagnosticsReport | null>(null);
  const [diagLoading, setDiagLoading] = useState(false);
  const [exportingDna, setExportingDna] = useState<string | null>(null);

  const snapshotInFlightRef = useRef(false);
  const pollSnapshot = useCallback(async () => {
    if (
      snapshotInFlightRef.current ||
      (typeof document !== 'undefined' && document.visibilityState === 'hidden')
    ) {
      return;
    }
    snapshotInFlightRef.current = true;
    try {
      const s = await nexusRpc<FullSystemSnapshot>('analyzer_snapshot');
      setSnap(s);
    } catch {
      // ignore transient poll glitch
    } finally {
      snapshotInFlightRef.current = false;
    }
  }, []);

  useEffect(() => {
    pollSnapshot();
    const id = window.setInterval(pollSnapshot, 1500);
    const onVis = () => {
      if (document.visibilityState === 'visible') pollSnapshot();
    };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      window.clearInterval(id);
      document.removeEventListener('visibilitychange', onVis);
    };
  }, [pollSnapshot]);

  const loadStartups = useCallback(async () => {
    try {
      const list = await nexusRpc<StartupAppEntry[]>('analyzer_startup_apps');
      setStartupApps(list);
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Unable to enumerate startup apps', 'error');
    }
  }, [notify]);

  const loadBenchmarks = useCallback(async () => {
    try {
      const list = await nexusRpc<BenchmarkRunRecord[]>('analyzer_list_benchmarks');
      setBenchmarks(list);
      if (list.length >= 2) {
        setCompareAfterId((prev) => prev || list[0].id);
        setCompareBeforeId((prev) => prev || list[1].id);
      } else if (list.length === 1) {
        setCompareAfterId(list[0].id);
        setCompareBeforeId(list[0].id);
      }
    } catch {
      // ignore
    }
  }, []);

  const loadDiagnostics = useCallback(async () => {
    setDiagLoading(true);
    try {
      const rep = await nexusRpc<SystemDiagnosticsReport>('analyzer_diagnostics');
      setDiagnostics(rep);
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Diagnostics failed', 'error');
    } finally {
      setDiagLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    if (category === 'os') {
      loadStartups();
    } else if (category === 'performance-lab') {
      loadBenchmarks();
    } else if (category === 'diagnostics') {
      loadDiagnostics();
      loadBenchmarks();
    }
  }, [category, loadStartups, loadBenchmarks, loadDiagnostics]);

  const runStorageScan = useCallback(async (overridePath?: string) => {
    setScanning(true);
    try {
      const report = await nexusRpc<StorageAnalysisReport>('analyzer_storage_scan', {
        path: (overridePath ?? scanPath).trim(),
      });
      setStorageReport(report);
      if (!scanPath.trim()) {
        setScanPath(report.root_path);
      }
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Storage scan failed', 'error');
    } finally {
      setScanning(false);
    }
  }, [notify, scanPath]);

  useEffect(() => {
    if (category === 'storage' && !storageReport && !scanning) {
      runStorageScan('');
    }
  }, [category, storageReport, scanning, runStorageScan]);

  const confirmStartupToggle = async () => {
    if (!pendingToggle) return;
    try {
      await nexusRpc('analyzer_toggle_startup', {
        id: pendingToggle.entry.id,
        enabled: pendingToggle.nextEnabled,
        confirmed: true,
      });
      notify(
        `Startup item "${pendingToggle.entry.name}" ${
          pendingToggle.nextEnabled ? 'enabled' : 'disabled'
        }.`,
        'success'
      );
      loadStartups();
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Could not toggle startup item', 'error');
    }
  };

  const executeBenchmark = async (mode: 'full' | 'cpu' | 'memory' | 'storage' | 'gpu') => {
    setBenchBusy(mode);
    try {
      let gpuRes: GpuBenchmarkResult | null = null;
      if (mode === 'full' || mode === 'gpu') {
        gpuRes = await measureWebGlGpuBenchmark();
      }
      const created = await nexusRpc<BenchmarkRunRecord>('analyzer_run_benchmark', {
        suite_mode: mode,
        gpu_result: gpuRes,
      });
      const updated = await nexusRpc<BenchmarkRunRecord[]>('analyzer_list_benchmarks');
      setBenchmarks(updated);
      setCompareAfterId(created.id);
      if (updated.length >= 2) {
        setCompareBeforeId(updated[1].id);
      } else {
        setCompareBeforeId(created.id);
      }
      notify(
        `Performance Lab (${mode.toUpperCase()}) completed in ${created.total_duration_ms} ms.`,
        'success'
      );
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Benchmark failed', 'error');
    } finally {
      setBenchBusy(null);
    }
  };

  const deleteBenchmarkRun = async (id: string) => {
    try {
      await nexusRpc('analyzer_delete_benchmark', { id });
      const updated = await nexusRpc<BenchmarkRunRecord[]>('analyzer_list_benchmarks');
      setBenchmarks(updated);
      notify('Benchmark run removed from history.', 'info');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Delete failed', 'error');
    }
  };

  const exportPcDnaReport = async (format: 'html' | 'json') => {
    setExportingDna(format);
    try {
      const res = await nexusRpc<DnaReportExportResult>('analyzer_export_dna_report', {
        format,
      });
      triggerTextBlobDownload(
        res.content,
        res.filename,
        format === 'json'
          ? 'application/json;charset=utf-8'
          : 'text/html;charset=utf-8'
      );
      notify(`PC DNA Report exported (${res.filename}).`, 'success');
    } catch (e: unknown) {
      notify(e instanceof Error ? e.message : 'Report export failed', 'error');
    } finally {
      setExportingDna(null);
    }
  };

  if (!snap) {
    return (
      <GlassCard className="p-8 text-center text-sm text-[var(--text-muted)]">
        <Loader2 className="w-5 h-5 animate-spin mx-auto mb-2 text-[var(--nexus-accent-ink)]" />
        Initializing native hardware telemetry & SMBIOS sensors…
      </GlassCard>
    );
  }

  const isAdvancedView = category !== 'overview';
  const cpuTempAvailable =
    snap.cpu.temperature_celsius !== null &&
    Number.isFinite(snap.cpu.temperature_celsius);
  const gpuTempAvailable =
    snap.gpu.temperature_celsius !== null &&
    Number.isFinite(snap.gpu.temperature_celsius);
  const gpuUsageAvailable =
    snap.gpu.usage_pct !== null && Number.isFinite(snap.gpu.usage_pct);
  const osVersionLabel = (snap.specs.long_os_version || snap.specs.os_name || '')
    .toLowerCase()
    .includes('windows')
    ? 'Windows Version'
    : 'OS Version';
  const osVersionValue =
    snap.specs.long_os_version ||
    `${snap.specs.os_name} ${snap.specs.os_version}`.trim() ||
    'Unavailable';

  const beforeRun = benchmarks.find((b) => b.id === compareBeforeId) || null;
  const afterRun = benchmarks.find((b) => b.id === compareAfterId) || benchmarks[0] || null;

  return (
    <div className="space-y-5" data-testid="pc-analyzer-module">
      {/* Clean Header + Secondary Diagnostics View Switch */}
      <SectionHeader
        title="PC Analyzer"
        subtitle={
          isAdvancedView
            ? 'Secondary hardware diagnostics & benchmarks'
            : 'Essential hardware & system status'
        }
        icon={<Cpu className="w-5 h-5" />}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {isAdvancedView && (
              <>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={exportingDna !== null}
                  onClick={() => exportPcDnaReport('json')}
                  testId="export-dna-json-btn"
                >
                  <FileJson className="w-3.5 h-3.5" /> Export JSON
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={exportingDna !== null}
                  onClick={() => exportPcDnaReport('html')}
                  testId="export-dna-html-btn"
                >
                  <Download className="w-3.5 h-3.5" /> Export Report
                </GlassButton>
              </>
            )}
            <GlassButton
              size="sm"
              variant={isAdvancedView ? 'primary' : 'secondary'}
              testId="analyzer-advanced-toggle"
              onClick={() =>
                setCategory(isAdvancedView ? 'overview' : 'processor')
              }
            >
              {isAdvancedView ? 'Essential Overview' : 'Advanced Diagnostics'}
            </GlassButton>
          </div>
        }
      />

      {/* Secondary Navigation Bar (visible only when Advanced Diagnostics is open) */}
      {isAdvancedView && (
        <SegmentedGlassBar
          options={ADVANCED_TABS}
          value={category as Exclude<AnalyzerCategoryId, 'overview'>}
          onChange={(next) => setCategory(next)}
          layoutId="pc-analyzer-advanced-tabs"
          size="xs"
        />
      )}

      <AnimatedTabViewport activeKey={category}>
      {/* =====================================================================
          1. ESSENTIAL MAIN VIEW (CPU, GPU, RAM, STORAGE, SYSTEM ONLY)
         ===================================================================== */}
      {category === 'overview' && (
        <div className="space-y-4" data-testid="analyzer-essential-overview">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* CPU */}
            <GlassCard testId="analyzer-cpu-panel" className="p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <Cpu className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                <span>CPU</span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Processor</span>
                  <span
                    data-testid="analyzer-cpu-name"
                    className="font-semibold text-[var(--text-primary)] text-right truncate"
                  >
                    {snap.cpu.model || 'Unavailable'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Utilization</span>
                  <span
                    data-testid="analyzer-cpu-utilization"
                    className="font-semibold tabular-nums text-[var(--text-primary)]"
                  >
                    {snap.cpu.global_usage_pct.toFixed(1)}%
                  </span>
                </div>
                {cpuTempAvailable && (
                  <div
                    data-testid="analyzer-cpu-temperature"
                    className="flex items-baseline justify-between gap-4"
                  >
                    <span className="text-[var(--text-muted)] shrink-0">Temperature</span>
                    <span className="font-medium tabular-nums text-[var(--text-secondary)]">
                      {snap.cpu.temperature_celsius!.toFixed(1)} °C
                    </span>
                  </div>
                )}
              </div>

              <div className="h-1.5 rounded-full glass-track overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.max(0, Math.min(100, snap.cpu.global_usage_pct))}%`,
                    backgroundColor: 'var(--nexus-accent)',
                  }}
                />
              </div>
            </GlassCard>

            {/* GPU */}
            <GlassCard testId="analyzer-gpu-panel" className="p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <MonitorSpeaker className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                <span>GPU</span>
              </div>

              <div className="space-y-2.5 text-xs">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Graphics Card</span>
                  <span
                    data-testid="analyzer-gpu-name"
                    className="font-semibold text-[var(--text-primary)] text-right truncate"
                  >
                    {snap.gpu.model || 'Unavailable'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">Utilization</span>
                  <span
                    data-testid="analyzer-gpu-utilization"
                    className="font-semibold tabular-nums text-[var(--text-primary)]"
                  >
                    {gpuUsageAvailable ? `${snap.gpu.usage_pct!.toFixed(1)}%` : 'Unavailable'}
                  </span>
                </div>
                {gpuTempAvailable && (
                  <div
                    data-testid="analyzer-gpu-temperature"
                    className="flex items-baseline justify-between gap-4"
                  >
                    <span className="text-[var(--text-muted)] shrink-0">Temperature</span>
                    <span className="font-medium tabular-nums text-[var(--text-secondary)]">
                      {snap.gpu.temperature_celsius!.toFixed(1)} °C
                    </span>
                  </div>
                )}
              </div>

              {gpuUsageAvailable && (
                <div className="h-1.5 rounded-full glass-track overflow-hidden">
                  <div
                    className="h-full rounded-full transition-all duration-300"
                    style={{
                      width: `${Math.max(0, Math.min(100, snap.gpu.usage_pct!))}%`,
                      backgroundColor: 'var(--nexus-accent)',
                    }}
                  />
                </div>
              )}
            </GlassCard>

            {/* RAM */}
            <GlassCard testId="analyzer-ram-panel" className="p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <MemoryStick className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                <span>RAM</span>
              </div>

              <div className="grid grid-cols-3 gap-3 pt-0.5 text-xs tabular-nums">
                <div className="rounded-xl solid-surface-subtle px-3 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Total</div>
                  <div
                    data-testid="analyzer-ram-total"
                    className="font-bold text-sm text-[var(--text-primary)] mt-0.5"
                  >
                    {formatBytes(snap.memory.total_bytes)}
                  </div>
                </div>
                <div className="rounded-xl solid-surface-subtle px-3 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Used</div>
                  <div
                    data-testid="analyzer-ram-used"
                    className="font-bold text-sm text-[var(--text-primary)] mt-0.5"
                  >
                    {formatBytes(snap.memory.used_bytes)}
                  </div>
                </div>
                <div className="rounded-xl solid-surface-subtle px-3 py-2.5">
                  <div className="text-[11px] text-[var(--text-muted)]">Available</div>
                  <div
                    data-testid="analyzer-ram-available"
                    className="font-bold text-sm text-[var(--text-primary)] mt-0.5"
                  >
                    {formatBytes(snap.memory.available_bytes)}
                  </div>
                </div>
              </div>

              <div className="h-1.5 rounded-full glass-track overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${
                      snap.memory.total_bytes > 0
                        ? Math.max(
                            0,
                            Math.min(
                              100,
                              (snap.memory.used_bytes / snap.memory.total_bytes) * 100
                            )
                          )
                        : 0
                    }%`,
                    backgroundColor: 'var(--nexus-accent)',
                  }}
                />
              </div>
            </GlassCard>

            {/* System */}
            <GlassCard testId="analyzer-system-panel" className="p-5 space-y-3.5">
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                <Laptop className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                <span>System</span>
              </div>

              <div className="space-y-3 pt-0.5 text-xs">
                <div className="flex items-baseline justify-between gap-4">
                  <span className="text-[var(--text-muted)] shrink-0">{osVersionLabel}</span>
                  <span
                    data-testid="analyzer-system-os"
                    className="font-semibold text-[var(--text-primary)] text-right"
                  >
                    {osVersionValue}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-4 pt-2.5 border-t border-[var(--solid-card-border)]">
                  <span className="text-[var(--text-muted)] shrink-0">Architecture</span>
                  <span
                    data-testid="analyzer-system-arch"
                    className="font-semibold font-mono text-[var(--text-primary)]"
                  >
                    {snap.specs.arch || 'Unavailable'}
                  </span>
                </div>
              </div>
            </GlassCard>
          </div>

          {/* Storage */}
          <GlassCard testId="analyzer-storage-panel" className="p-5 space-y-3.5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <HardDrive className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
              <span>Storage</span>
            </div>

            {snap.drives.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">Unavailable</p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {snap.drives.map((drv) => {
                  const cleanName =
                    drv.name && drv.name !== drv.mount_point
                      ? `${drv.name} (${drv.mount_point})`
                      : drv.mount_point || drv.name || 'Drive';
                  const usedPct =
                    drv.total_bytes > 0
                      ? Math.max(
                          0,
                          Math.min(
                            100,
                            ((drv.total_bytes - drv.available_bytes) / drv.total_bytes) * 100
                          )
                        )
                      : 0;
                  return (
                    <div
                      key={`${drv.mount_point}-${drv.name}`}
                      data-testid="analyzer-storage-drive"
                      className="rounded-xl solid-surface-subtle px-4 py-3 space-y-2 text-xs tabular-nums"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <span className="font-semibold text-[var(--text-primary)] truncate">
                          {cleanName}
                        </span>
                        <span className="text-[var(--text-secondary)] shrink-0">
                          {formatBytes(drv.available_bytes)} free of{' '}
                          {formatBytes(drv.total_bytes)}
                        </span>
                      </div>
                      <div className="h-1.5 rounded-full glass-track overflow-hidden">
                        <div
                          className="h-full rounded-full"
                          style={{
                            width: `${usedPct}%`,
                            backgroundColor: 'var(--nexus-accent)',
                          }}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* =====================================================================
          2. PROCESSOR
         ===================================================================== */}
      {category === 'processor' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassCard className="lg:col-span-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="nexus-eyebrow">Silicon Architecture</span>
                  <h3 className="text-base font-bold mt-0.5">{snap.cpu.model}</h3>
                </div>
                <StatusBadge
                  label={`${snap.cpu.global_usage_pct.toFixed(1)}% Load`}
                  tone="accent"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <SpecRow label="Vendor ID" value={snap.cpu.vendor || null} mono />
                <SpecRow
                  label="Architecture"
                  value={snap.cpu.architecture || snap.specs.arch}
                  mono
                />
                <SpecRow
                  label="Physical Cores"
                  value={
                    snap.cpu.physical_cores !== null
                      ? `${snap.cpu.physical_cores} Cores`
                      : null
                  }
                />
                <SpecRow
                  label="Logical Threads"
                  value={`${snap.cpu.logical_cores} Threads`}
                />
                <SpecRow
                  label="Current Clock"
                  value={
                    snap.cpu.frequency_mhz > 0 ? `${snap.cpu.frequency_mhz} MHz` : null
                  }
                />
                <SpecRow
                  label="Max Rated Clock"
                  value={
                    snap.cpu.max_frequency_mhz
                      ? `${snap.cpu.max_frequency_mhz} MHz`
                      : null
                  }
                />
                <SpecRow label="L1 Cache" value={formatCacheKb(snap.cpu.l1_cache_kb)} />
                <SpecRow label="L2 Cache" value={formatCacheKb(snap.cpu.l2_cache_kb)} />
                <SpecRow label="L3 Cache" value={formatCacheKb(snap.cpu.l3_cache_kb)} />
                <SpecRow
                  label="Package Temperature"
                  value={
                    snap.cpu.temperature_celsius !== null
                      ? `${snap.cpu.temperature_celsius.toFixed(1)} °C`
                      : null
                  }
                  unavailableLabel="Sensor Unavailable"
                />
              </div>

              {snap.cpu.stepping_info && (
                <SpecRow label="CPUID Stepping" value={snap.cpu.stepping_info} mono />
              )}

              {/* Instruction Set Flags */}
              <div className="pt-2">
                <div className="nexus-eyebrow mb-2">Detected CPUID Instruction Sets</div>
                {snap.cpu.instruction_sets && snap.cpu.instruction_sets.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {snap.cpu.instruction_sets.map((flag) => (
                      <StatusBadge key={flag} label={flag} tone="accent" />
                    ))}
                  </div>
                ) : (
                  <StatusBadge label="Standard Platform ISA" tone="neutral" />
                )}
              </div>
            </GlassCard>

            <TelemetryCard className="flex flex-col justify-between gap-4">
              <div>
                <span className="nexus-eyebrow">Live Utilization</span>
                <div className="flex items-center justify-between mt-3">
                  <div>
                    <div className="nexus-metric-xl">
                      {snap.cpu.global_usage_pct.toFixed(1)}%
                    </div>
                    <p className="text-xs text-[var(--text-muted)] mt-1">
                      Aggregate across {snap.cpu.logical_cores} threads
                    </p>
                  </div>
                  <RadialGaugeRing
                    value={snap.cpu.global_usage_pct}
                    size={76}
                    strokeWidth={7}
                    color="var(--nexus-accent)"
                  />
                </div>
              </div>
              <MultiSeriesTelemetryChart
                timestampsMs={snap.history.map((h) => h.timestamp_ms)}
                series={[
                  {
                    id: 'cpu_only',
                    label: 'CPU %',
                    color: 'var(--nexus-accent)',
                    values: snap.history.map((h) => h.cpu_pct),
                  },
                ]}
                max={100}
                unit="%"
                height={145}
                timeRange={chartRange}
                onTimeRangeChange={setChartRange}
                sampleIntervalSec={1.5}
                idSuffix="cpu_tab"
              />
            </TelemetryCard>
          </div>

          {/* Per-Core Utilization Matrix */}
          <GlassCard className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="nexus-heading-md">Per-Thread Utilization Matrix</h3>
              <span className="text-xs text-[var(--text-muted)] tabular-nums">
                {snap.cpu.per_core_usage_pct.length} Logical Processors
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 xl:grid-cols-8 gap-2.5">
              {snap.cpu.per_core_usage_pct.map((pct, idx) => (
                <div key={idx} className="solid-surface-subtle rounded-xl p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] tabular-nums">
                    <span className="text-[var(--text-muted)] font-mono">T{idx}</span>
                    <span className="font-bold">{pct.toFixed(0)}%</span>
                  </div>
                  <div className="h-1.5 rounded-full glass-track overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${Math.min(100, pct)}%`,
                        backgroundColor:
                          pct >= 85
                            ? '#fb7185'
                            : pct >= 60
                              ? '#fbbf24'
                              : 'var(--nexus-accent)',
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </GlassCard>
        </div>
      )}

      {/* =====================================================================
          3. GRAPHICS
         ===================================================================== */}
      {category === 'graphics' && (
        <div className="space-y-4">
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl accent-pill flex items-center justify-center">
                  <MonitorSpeaker className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="nexus-heading-md">
                    {snap.gpu.model || 'Graphics Subsystem'}
                  </h3>
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">{snap.gpu.note}</p>
                </div>
              </div>
              <StatusBadge
                label={
                  snap.gpu.usage_pct !== null
                    ? `Live Load ${snap.gpu.usage_pct.toFixed(1)}%`
                    : snap.gpu.detected
                      ? 'Adapter Detected • Counter Unavailable'
                      : 'Dedicated GPU Sensor Unavailable'
                }
                tone={snap.gpu.usage_pct !== null ? 'success' : 'neutral'}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              <SpecRow label="Primary Adapter" value={snap.gpu.model} copyable />
              <SpecRow label="Vendor" value={snap.gpu.vendor} />
              <SpecRow label="Driver Version" value={snap.gpu.driver_version} mono />
              <SpecRow label="Driver Date" value={snap.gpu.driver_date} />
              <SpecRow
                label="Dedicated VRAM"
                value={
                  snap.gpu.vram_total_mb !== null
                    ? `${snap.gpu.vram_total_mb} MB`
                    : null
                }
                unavailableLabel="Shared / Unavailable"
              />
              <SpecRow
                label="Used VRAM"
                value={
                  snap.gpu.vram_used_mb !== null ? `${snap.gpu.vram_used_mb} MB` : null
                }
                unavailableLabel="Counter Unavailable"
              />
              <SpecRow
                label="GPU Utilization"
                value={
                  snap.gpu.usage_pct !== null
                    ? `${snap.gpu.usage_pct.toFixed(1)}%`
                    : null
                }
                unavailableLabel="Counter Unavailable"
              />
              <SpecRow
                label="GPU Temperature"
                value={
                  snap.gpu.temperature_celsius !== null
                    ? `${snap.gpu.temperature_celsius.toFixed(1)} °C`
                    : null
                }
                unavailableLabel="Sensor Unavailable"
              />
              <SpecRow
                label="Enumerated Adapters"
                value={`${snap.gpu.adapters?.length ?? (snap.gpu.detected ? 1 : 0)}`}
              />
            </div>
          </GlassCard>

          {snap.gpu.adapters && snap.gpu.adapters.length > 1 && (
            <GlassCard className="space-y-3">
              <h3 className="nexus-heading-md">All Detected Display / Compute Adapters</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {snap.gpu.adapters.map((ad) => (
                  <div key={ad.index} className="solid-surface-subtle rounded-xl p-4 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">{ad.model}</span>
                      <StatusBadge label={`GPU #${ad.index}`} tone="accent" />
                    </div>
                    <div className="text-xs text-[var(--text-muted)] space-y-1">
                      <div>Vendor: {ad.vendor}</div>
                      <div>Driver: {ad.driver_version || 'Unavailable'}</div>
                      <div>
                        VRAM:{' '}
                        {ad.vram_total_mb !== null ? `${ad.vram_total_mb} MB` : 'Unavailable'}
                      </div>
                      {ad.bus_info && <div>Bus: {ad.bus_info}</div>}
                    </div>
                  </div>
                ))}
              </div>
            </GlassCard>
          )}
        </div>
      )}

      {/* =====================================================================
          4. MEMORY
         ===================================================================== */}
      {category === 'memory' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassCard className="lg:col-span-2 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="nexus-heading-md">Physical Memory & Virtual Swap</h3>
                <StatusBadge
                  label={`${snap.memory.usage_pct.toFixed(1)}% Allocated`}
                  tone={snap.memory.usage_pct >= 88 ? 'warning' : 'success'}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <SpecRow
                  label="Total Physical RAM"
                  value={formatBytes(snap.memory.total_bytes)}
                />
                <SpecRow
                  label="In-Use Physical RAM"
                  value={formatBytes(snap.memory.used_bytes)}
                />
                <SpecRow
                  label="Available Physical RAM"
                  value={formatBytes(snap.memory.available_bytes)}
                />
                <SpecRow
                  label="OS Page Cache / Buffers"
                  value={
                    snap.memory.cached_bytes !== null &&
                    snap.memory.cached_bytes !== undefined
                      ? formatBytes(snap.memory.cached_bytes)
                      : null
                  }
                />
                <SpecRow
                  label="Virtual Swap Total"
                  value={formatBytes(snap.memory.swap_total_bytes)}
                />
                <SpecRow
                  label="Virtual Swap Used"
                  value={formatBytes(snap.memory.swap_used_bytes)}
                />
                <SpecRow
                  label="DIMM Type (SMBIOS)"
                  value={snap.memory.memory_type}
                  unavailableLabel="Privileged SMBIOS Only"
                />
                <SpecRow
                  label="Configured Clock"
                  value={snap.memory.speed_mts ? `${snap.memory.speed_mts} MT/s` : null}
                  unavailableLabel="Privileged SMBIOS Only"
                />
              </div>

              {snap.memory.hardware_detail_note && (
                <p className="text-xs text-[var(--text-muted)] pt-1">
                  {snap.memory.hardware_detail_note}
                </p>
              )}
            </GlassCard>

            <TelemetryCard className="flex flex-col justify-between gap-4">
              <div className="flex items-center justify-between">
                <div>
                  <span className="nexus-eyebrow">RAM Allocation</span>
                  <div className="nexus-metric-xl mt-1">
                    {snap.memory.usage_pct.toFixed(1)}%
                  </div>
                </div>
                <RadialGaugeRing
                  value={snap.memory.usage_pct}
                  size={74}
                  strokeWidth={7}
                  color="#34d399"
                />
              </div>
              <MultiSeriesTelemetryChart
                timestampsMs={snap.history.map((h) => h.timestamp_ms)}
                series={[
                  {
                    id: 'ram_only',
                    label: 'Memory %',
                    color: '#34d399',
                    values: snap.history.map((h) => h.ram_pct),
                  },
                ]}
                max={100}
                unit="%"
                height={145}
                timeRange={chartRange}
                onTimeRangeChange={setChartRange}
                sampleIntervalSec={1.5}
                idSuffix="ram_tab"
              />
            </TelemetryCard>
          </div>
        </div>
      )}

      {/* =====================================================================
          5. STORAGE
         ===================================================================== */}
      {category === 'storage' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snap.drives.length === 0 ? (
              <GlassCard className="md:col-span-2 text-xs text-[var(--text-muted)]">
                No standard mounted block volumes reported by host OS.
              </GlassCard>
            ) : (
              snap.drives.map((d, idx) => (
                <GlassCard key={`${d.mount_point}_${idx}`} className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl accent-pill flex items-center justify-center shrink-0">
                        <HardDrive className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-sm truncate">
                          {d.name || d.mount_point}
                        </div>
                        <div className="text-xs text-[var(--text-muted)] font-mono truncate">
                          {d.mount_point} • {d.file_system} • {d.media_type}
                        </div>
                      </div>
                    </div>
                    <StatusBadge
                      label={d.health_status || 'S.M.A.R.T. Unexposed'}
                      tone={d.health_status ? 'success' : 'neutral'}
                    />
                  </div>

                  <div className="flex items-center justify-between text-xs tabular-nums">
                    <span>
                      Used: <strong>{formatBytes(d.used_bytes)}</strong> ({d.usage_pct}%)
                    </span>
                    <span>
                      Free: <strong>{formatBytes(d.available_bytes)}</strong> of{' '}
                      {formatBytes(d.total_bytes)}
                    </span>
                  </div>

                  <div className="h-2 rounded-full glass-track overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        d.usage_pct >= 90
                          ? 'bg-rose-400'
                          : d.usage_pct >= 78
                            ? 'bg-amber-400'
                            : 'bg-[var(--nexus-accent)]'
                      }`}
                      style={{ width: `${Math.min(100, d.usage_pct)}%` }}
                    />
                  </div>
                </GlassCard>
              ))
            )}
          </div>

          {/* Interactive Directory Space & Largest Files Analyzer */}
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="nexus-heading-md flex items-center gap-2">
                  <FolderSearch className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                  Directory Space & Largest File Analyzer
                </h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Bounded non-symlink scan identifying top directory consumers and largest files
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5">
              <input
                type="text"
                value={scanPath}
                onChange={(e) => setScanPath(e.target.value)}
                placeholder="Enter folder path to analyze (leave blank for NEXUS workspace)…"
                className="liquid-input flex-1 rounded-xl px-4 py-2 text-sm font-mono"
              />
              <GlassButton
                variant="primary"
                disabled={scanning}
                onClick={() => runStorageScan()}
              >
                <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scanning…' : 'Analyze Folder'}
              </GlassButton>
            </div>

            {storageReport && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">
                    Top Entries in {storageReport.root_path} (
                    {formatBytes(storageReport.total_scanned_bytes)} across{' '}
                    {storageReport.file_count} files)
                  </div>
                  <div className="space-y-1.5">
                    {storageReport.top_entries.map((e) => (
                      <div
                        key={e.path}
                        className="solid-surface-subtle rounded-xl px-3 py-2 text-xs space-y-1"
                      >
                        <div className="flex justify-between gap-2">
                          <span className="font-medium truncate">
                            {e.is_dir ? '📁 ' : '📄 '}
                            {e.name}
                          </span>
                          <span className="tabular-nums shrink-0 font-semibold">
                            {formatBytes(e.size_bytes)} ({e.pct_of_scanned}%)
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full glass-track overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[var(--nexus-accent)]"
                            style={{ width: `${Math.min(100, e.pct_of_scanned)}%` }}
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[var(--text-secondary)]">
                    Largest Individual Files
                  </div>
                  <div className="space-y-1.5 max-h-72 overflow-y-auto">
                    {storageReport.largest_files.map((f) => (
                      <div
                        key={f.path}
                        className="solid-surface-subtle rounded-xl px-3 py-2 text-xs flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <div className="font-medium truncate">{f.name}</div>
                          <div className="text-[11px] text-[var(--text-muted)] truncate font-mono">
                            {f.path}
                          </div>
                        </div>
                        <span className="font-bold tabular-nums shrink-0">
                          {formatBytes(f.size_bytes)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </GlassCard>
        </div>
      )}

      {/* =====================================================================
          6. MOTHERBOARD
         ===================================================================== */}
      {category === 'motherboard' && (
        <GlassCard className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl accent-pill flex items-center justify-center">
                <CircuitBoard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="nexus-heading-md">Motherboard, Chassis & UEFI / SMBIOS</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  {snap.motherboard?.note || 'Direct SMBIOS / Firmware table inspection'}
                </p>
              </div>
            </div>
            <StatusBadge
              label={snap.motherboard?.firmware_mode || 'Firmware Mode Unavailable'}
              tone="accent"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            <SpecRow
              label="Baseboard Manufacturer"
              value={snap.motherboard?.board_vendor}
              copyable
            />
            <SpecRow
              label="Baseboard Model"
              value={snap.motherboard?.board_model}
              copyable
            />
            <SpecRow label="Baseboard Revision" value={snap.motherboard?.board_version} mono />
            <SpecRow label="System Manufacturer" value={snap.motherboard?.system_vendor} />
            <SpecRow label="System Product Name" value={snap.motherboard?.system_product} />
            <SpecRow label="Chassis Form Factor" value={snap.motherboard?.chassis_type} />
            <SpecRow label="BIOS / UEFI Vendor" value={snap.motherboard?.bios_vendor} />
            <SpecRow
              label="BIOS / UEFI Version"
              value={snap.motherboard?.bios_version}
              mono
              copyable
            />
            <SpecRow label="BIOS Release Date" value={snap.motherboard?.bios_release_date} />
            <SpecRow label="Firmware Boot Mode" value={snap.motherboard?.firmware_mode} />
            <SpecRow
              label="UEFI Secure Boot"
              value={snap.motherboard?.secure_boot}
              unavailableLabel="Unavailable"
            />
          </div>
        </GlassCard>
      )}

      {/* =====================================================================
          7. NETWORK
         ===================================================================== */}
      {category === 'network' && (
        <div className="space-y-4">
          <TelemetryCard className="p-5">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
              <div>
                <h3 className="nexus-heading-md">Live Network Throughput History</h3>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Real-time aggregate host interface receive (↓ RX) & transmit (↑ TX) bandwidth
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs tabular-nums">
                <span className="text-[var(--nexus-accent-ink)] font-semibold">
                  ↓ {formatSpeed(snap.total_rx_bps)}
                </span>
                <span className="text-indigo-400 font-semibold">
                  ↑ {formatSpeed(snap.total_tx_bps)}
                </span>
              </div>
            </div>

            <MultiSeriesTelemetryChart
              timestampsMs={snap.history.map((h) => h.timestamp_ms)}
              series={[
                {
                  id: 'net_rx',
                  label: 'Download (RX)',
                  color: 'var(--nexus-accent)',
                  values: snap.history.map((h) => h.rx_bps),
                },
                {
                  id: 'net_tx',
                  label: 'Upload (TX)',
                  color: '#818cf8',
                  values: snap.history.map((h) => h.tx_bps),
                  fill: false,
                },
              ]}
              formatValue={(v) => formatSpeed(v)}
              height={172}
              timeRange={chartRange}
              onTimeRangeChange={setChartRange}
              sampleIntervalSec={1.5}
              idSuffix="net_tab"
            />
          </TelemetryCard>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {snap.networks.length === 0 ? (
              <GlassCard className="md:col-span-2 text-xs text-[var(--text-muted)]">
                No active external network adapters detected.
              </GlassCard>
            ) : (
              snap.networks.map((n) => (
                <GlassCard key={n.name} className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Network className="w-4 h-4 text-[var(--nexus-accent-ink)] shrink-0" />
                      <span className="font-bold text-sm truncate">{n.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {n.interface_type && (
                        <StatusBadge label={n.interface_type} tone="neutral" />
                      )}
                      <StatusBadge
                        label={n.oper_state || 'Up'}
                        tone={
                          (n.oper_state || 'Up').toLowerCase() === 'up'
                            ? 'success'
                            : 'warning'
                        }
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <SpecRow label="MAC Address" value={n.mac_address} mono copyable />
                    <SpecRow
                      label="Negotiated Link"
                      value={
                        n.link_speed_mbps ? `${n.link_speed_mbps} Mbps` : null
                      }
                    />
                    <SpecRow
                      label="MTU"
                      value={n.mtu ? `${n.mtu} bytes` : null}
                    />
                    <SpecRow
                      label="Live RX / TX"
                      value={`↓ ${formatSpeed(n.rx_bytes_per_sec)} • ↑ ${formatSpeed(n.tx_bytes_per_sec)}`}
                    />
                    <SpecRow
                      label="Total Received"
                      value={formatBytes(n.total_rx_bytes)}
                    />
                    <SpecRow
                      label="Total Sent"
                      value={formatBytes(n.total_tx_bytes)}
                    />
                  </div>

                  {n.ip_addresses && n.ip_addresses.length > 0 && (
                    <div className="pt-1">
                      <div className="nexus-eyebrow mb-1.5">Bound IP Addresses</div>
                      <div className="flex flex-wrap gap-1.5">
                        {n.ip_addresses.map((ip) => (
                          <span
                            key={ip}
                            className="px-2.5 py-1 rounded-lg solid-surface-subtle font-mono text-[11px]"
                          >
                            {ip}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                </GlassCard>
              ))
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          8. OPERATING SYSTEM (+ Startup Application Manager)
         ===================================================================== */}
      {category === 'os' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            <GlassCard className="lg:col-span-2 space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="nexus-heading-md flex items-center gap-2">
                  <Laptop className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                  Operating System & Kernel Environment
                </h3>
                <StatusBadge label={snap.specs.os_name} tone="accent" />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <SpecRow label="Edition / Distribution" value={snap.specs.long_os_version} />
                <SpecRow label="OS Version" value={snap.specs.os_version} mono />
                <SpecRow label="Kernel / Build" value={snap.specs.kernel_version} mono copyable />
                <SpecRow label="Hostname" value={snap.specs.hostname} mono copyable />
                <SpecRow label="CPU Architecture" value={snap.specs.arch} mono />
                <SpecRow label="System Uptime" value={formatDuration(snap.specs.uptime_secs)} />
                <SpecRow label="Boot Time (UTC)" value={snap.specs.boot_time_utc} mono />
                <SpecRow label="Local Timezone" value={snap.specs.timezone} />
              </div>
            </GlassCard>

            <GlassCard className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="nexus-heading-md flex items-center gap-2">
                  <BatteryCharging className="w-4 h-4 text-emerald-400" />
                  Power & Battery Telemetry
                </h3>
                <StatusBadge
                  label={snap.battery.available ? 'Battery Present' : 'AC Desktop'}
                  tone={snap.battery.available ? 'success' : 'neutral'}
                />
              </div>
              <SpecRow
                label="Charge Level"
                value={
                  snap.battery.charge_pct !== null
                    ? `${snap.battery.charge_pct.toFixed(0)}%`
                    : null
                }
              />
              <SpecRow label="Power State" value={snap.battery.status} />
              <SpecRow
                label="Battery Health"
                value={
                  snap.battery.health_pct !== null
                    ? `${snap.battery.health_pct.toFixed(1)}%`
                    : null
                }
              />
              <p className="text-xs text-[var(--text-muted)] pt-1">{snap.battery.note}</p>
            </GlassCard>
          </div>

          <ExpandableGlassPanel
            title="Login Startup Application Manager"
            subtitle="Inspect and toggle user-level autostart entries (explicit confirmation required)"
            badge={<StatusBadge label={`${startupApps.length} Entries`} tone="neutral" />}
            defaultOpen
          >
            {startupApps.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)] py-4 text-center">
                No user or system autostart entries found on this host.
              </p>
            ) : (
              <div className="divide-y divide-[var(--solid-card-border)]">
                {startupApps.map((app) => (
                  <div
                    key={app.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-4"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm">{app.name}</span>
                        <StatusBadge
                          label={app.enabled ? 'Enabled' : 'Disabled'}
                          tone={app.enabled ? 'success' : 'neutral'}
                        />
                        {!app.user_modifiable && (
                          <StatusBadge label="Admin Required" tone="warning" />
                        )}
                      </div>
                      <div className="text-xs text-[var(--text-muted)] font-mono truncate max-w-xl mt-0.5">
                        {app.command}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)]">{app.location}</div>
                    </div>
                    <GlassButton
                      size="sm"
                      variant={app.enabled ? 'secondary' : 'primary'}
                      disabled={!app.user_modifiable}
                      onClick={() =>
                        setPendingToggle({ entry: app, nextEnabled: !app.enabled })
                      }
                    >
                      <Power className="w-3.5 h-3.5" />
                      {app.enabled ? 'Disable' : 'Enable'}
                    </GlassButton>
                  </div>
                ))}
              </div>
            )}
          </ExpandableGlassPanel>
        </div>
      )}

      {/* =====================================================================
          9. PERFORMANCE LAB (Measured Benchmarks + Persisted History + Comparison)
         ===================================================================== */}
      {category === 'performance-lab' && (
        <div className="space-y-4" data-testid="analyzer-performance-lab">
          <GlassCard className="space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <Flame className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                  <h3 className="nexus-heading-md">NEXUS Performance Lab</h3>
                  <StatusBadge label="Authentic Native Measurement" tone="accent" />
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-1 max-w-2xl">
                  Executes real native Rust CPU single/multi-core compute, 64 MiB memory bandwidth & pointer-chase latency, synced disk read/write/4K IOPS, and WebGL2 shader passes. Raw physical units are labeled{' '}
                  <strong className="text-emerald-400">Measured</strong>; tier labels are marked{' '}
                  <strong className="text-[var(--text-secondary)]">Interpretive</strong>.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <GlassButton
                  variant="primary"
                  disabled={benchBusy !== null}
                  onClick={() => executeBenchmark('full')}
                  testId="run-full-benchmark-btn"
                >
                  {benchBusy === 'full' ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-4 h-4" />
                  )}
                  {benchBusy === 'full' ? 'Running Suite…' : 'Run Full Benchmark Suite'}
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={benchBusy !== null}
                  onClick={() => executeBenchmark('cpu')}
                  testId="run-cpu-benchmark-btn"
                >
                  CPU Only
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={benchBusy !== null}
                  onClick={() => executeBenchmark('memory')}
                >
                  Memory Only
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={benchBusy !== null}
                  onClick={() => executeBenchmark('storage')}
                >
                  Storage Only
                </GlassButton>
                <GlassButton
                  size="sm"
                  variant="secondary"
                  disabled={benchBusy !== null}
                  onClick={() => executeBenchmark('gpu')}
                >
                  GPU Only
                </GlassButton>
              </div>
            </div>

            {/* Latest Measured Run Cards */}
            {afterRun ? (
              <div
                data-testid="benchmark-latest-results"
                className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3 pt-1"
              >
                {/* CPU Result */}
                <div className="solid-surface-subtle rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="nexus-eyebrow">CPU Compute</span>
                    <StatusBadge
                      label={afterRun.cpu ? 'Measured' : 'Not Run'}
                      tone={afterRun.cpu ? 'success' : 'neutral'}
                    />
                  </div>
                  {afterRun.cpu ? (
                    <>
                      <div className="nexus-metric-lg">
                        {afterRun.cpu.multi_thread_mops.toFixed(1)}{' '}
                        <span className="text-xs font-normal text-[var(--text-muted)]">
                          MOps/s
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                        <div>
                          Single-Core: <strong>{afterRun.cpu.single_thread_mops} MOps/s</strong>
                        </div>
                        <div>
                          Multi-Core Scaling:{' '}
                          <strong>
                            {afterRun.cpu.scaling_ratio}x ({afterRun.cpu.threads_used}T)
                          </strong>
                        </div>
                        <div>
                          SHA-256 Hash: <strong>{afterRun.cpu.sha256_mb_per_sec} MB/s</strong>
                        </div>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--solid-card-border)]">
                        {afterRun.cpu.interpretive_tier}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--text-muted)] py-4">
                      CPU benchmark not included in this run.
                    </p>
                  )}
                </div>

                {/* Memory Result */}
                <div className="solid-surface-subtle rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="nexus-eyebrow">Memory Bus</span>
                    <StatusBadge
                      label={afterRun.memory ? 'Measured' : 'Not Run'}
                      tone={afterRun.memory ? 'success' : 'neutral'}
                    />
                  </div>
                  {afterRun.memory ? (
                    <>
                      <div className="nexus-metric-lg">
                        {afterRun.memory.sequential_gb_per_sec.toFixed(2)}{' '}
                        <span className="text-xs font-normal text-[var(--text-muted)]">
                          GB/s
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                        <div>
                          Random Stride Latency:{' '}
                          <strong>{afterRun.memory.random_latency_ns} ns</strong>
                        </div>
                        <div>
                          Working Set: <strong>{afterRun.memory.working_set_mb} MiB</strong>
                        </div>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--solid-card-border)]">
                        {afterRun.memory.interpretive_tier}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--text-muted)] py-4">
                      Memory benchmark not included in this run.
                    </p>
                  )}
                </div>

                {/* Storage Result */}
                <div className="solid-surface-subtle rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="nexus-eyebrow">Storage I/O</span>
                    <StatusBadge
                      label={afterRun.storage ? 'Measured' : 'Not Run'}
                      tone={afterRun.storage ? 'success' : 'neutral'}
                    />
                  </div>
                  {afterRun.storage ? (
                    <>
                      <div className="nexus-metric-lg">
                        {afterRun.storage.seq_read_mb_per_sec.toFixed(0)}{' '}
                        <span className="text-xs font-normal text-[var(--text-muted)]">
                          MB/s Read
                        </span>
                      </div>
                      <div className="text-xs text-[var(--text-secondary)] space-y-1 tabular-nums">
                        <div>
                          Synced Seq Write:{' '}
                          <strong>{afterRun.storage.seq_write_mb_per_sec} MB/s</strong>
                        </div>
                        <div>
                          Random 4K Mixed:{' '}
                          <strong>{afterRun.storage.random_4k_iops.toFixed(0)} IOPS</strong>
                        </div>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--solid-card-border)]">
                        {afterRun.storage.interpretive_tier}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--text-muted)] py-4">
                      Storage benchmark not included in this run.
                    </p>
                  )}
                </div>

                {/* GPU Result */}
                <div className="solid-surface-subtle rounded-2xl p-4 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="nexus-eyebrow">GPU / Shader</span>
                    <StatusBadge
                      label={
                        afterRun.gpu?.supported
                          ? afterRun.gpu.is_software_rasterizer
                            ? 'Software GL'
                            : 'Measured'
                          : 'Unavailable'
                      }
                      tone={
                        afterRun.gpu?.supported
                          ? afterRun.gpu.is_software_rasterizer
                            ? 'warning'
                            : 'success'
                          : 'neutral'
                      }
                    />
                  </div>
                  {afterRun.gpu?.supported && afterRun.gpu.shader_mpixels_per_sec !== null ? (
                    <>
                      <div className="nexus-metric-lg">
                        {afterRun.gpu.shader_mpixels_per_sec.toFixed(1)}{' '}
                        <span className="text-xs font-normal text-[var(--text-muted)]">
                          MPix/s
                        </span>
                      </div>
                      <div
                        className="text-xs text-[var(--text-secondary)] truncate"
                        title={afterRun.gpu.renderer || ''}
                      >
                        {afterRun.gpu.renderer}
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] pt-1 border-t border-[var(--solid-card-border)]">
                        {afterRun.gpu.note}
                      </div>
                    </>
                  ) : (
                    <p className="text-xs text-[var(--text-muted)] py-2">
                      {afterRun.gpu?.note ||
                        'GPU compute pass not executed or unsupported in this session.'}
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <EmptyStatePanel
                icon={<Gauge className="w-5 h-5" />}
                title="No Benchmark Runs Recorded Yet"
                description="Click Run Full Benchmark Suite above to execute authentic CPU, Memory, Storage, and GPU measurements and establish your baseline."
              />
            )}
          </GlassCard>

          {/* Before-and-After Comparison + Persisted Run History */}
          {benchmarks.length > 0 && (
            <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
              <GlassCard className="space-y-3" testId="benchmark-comparison-card">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="nexus-heading-md flex items-center gap-2">
                    <ArrowUpDown className="w-4 h-4 text-[var(--nexus-accent-ink)]" />
                    Before & After Run Comparison
                  </h3>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Baseline Run (Before)
                    </label>
                    <select
                      value={compareBeforeId}
                      onChange={(e) => setCompareBeforeId(e.target.value)}
                      className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {benchmarks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.created_at.slice(0, 19).replace('T', ' ')} ({b.suite_mode.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[11px] text-[var(--text-muted)] mb-1">
                      Target Run (After)
                    </label>
                    <select
                      value={compareAfterId}
                      onChange={(e) => setCompareAfterId(e.target.value)}
                      className="liquid-input w-full rounded-xl px-3 py-2 text-xs"
                    >
                      {benchmarks.map((b) => (
                        <option key={b.id} value={b.id}>
                          {b.created_at.slice(0, 19).replace('T', ' ')} ({b.suite_mode.toUpperCase()})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {beforeRun && afterRun && (
                  <div className="divide-y divide-[var(--solid-card-border)] text-xs">
                    {[
                      {
                        label: 'CPU Single-Thread (MOps/s)',
                        b: beforeRun.cpu?.single_thread_mops,
                        a: afterRun.cpu?.single_thread_mops,
                        lowerBetter: false,
                      },
                      {
                        label: 'CPU Multi-Thread (MOps/s)',
                        b: beforeRun.cpu?.multi_thread_mops,
                        a: afterRun.cpu?.multi_thread_mops,
                        lowerBetter: false,
                      },
                      {
                        label: 'Memory Seq Bandwidth (GB/s)',
                        b: beforeRun.memory?.sequential_gb_per_sec,
                        a: afterRun.memory?.sequential_gb_per_sec,
                        lowerBetter: false,
                      },
                      {
                        label: 'Memory Random Latency (ns)',
                        b: beforeRun.memory?.random_latency_ns,
                        a: afterRun.memory?.random_latency_ns,
                        lowerBetter: true,
                      },
                      {
                        label: 'Storage Seq Read (MB/s)',
                        b: beforeRun.storage?.seq_read_mb_per_sec,
                        a: afterRun.storage?.seq_read_mb_per_sec,
                        lowerBetter: false,
                      },
                      {
                        label: 'Storage Seq Write (MB/s)',
                        b: beforeRun.storage?.seq_write_mb_per_sec,
                        a: afterRun.storage?.seq_write_mb_per_sec,
                        lowerBetter: false,
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="py-2 flex items-center justify-between gap-2 tabular-nums"
                      >
                        <span className="text-[var(--text-secondary)]">{row.label}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-[var(--text-muted)]">
                            {row.b !== undefined ? row.b : '—'} →{' '}
                            <strong className="text-[var(--text-primary)]">
                              {row.a !== undefined ? row.a : '—'}
                            </strong>
                          </span>
                          {deltaBadge(row.b, row.a, row.lowerBetter)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </GlassCard>

              <GlassCard className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="nexus-heading-md">Persisted Benchmark History</h3>
                  <StatusBadge label={`${benchmarks.length} Saved in SQLite`} tone="neutral" />
                </div>
                <div className="space-y-2 max-h-72 overflow-y-auto">
                  {benchmarks.map((b) => (
                    <div
                      key={b.id}
                      className="solid-surface-subtle rounded-xl p-3 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="font-semibold flex items-center gap-2">
                          <span>{b.suite_mode.toUpperCase()} Suite</span>
                          <span className="text-[11px] font-mono text-[var(--text-muted)]">
                            {b.created_at.slice(0, 19).replace('T', ' ')}
                          </span>
                        </div>
                        <div className="text-[11px] text-[var(--text-muted)] tabular-nums mt-0.5 truncate">
                          {b.cpu ? `CPU ${b.cpu.multi_thread_mops} MOps/s • ` : ''}
                          {b.memory ? `RAM ${b.memory.sequential_gb_per_sec} GB/s • ` : ''}
                          {b.storage ? `Disk ${b.storage.seq_write_mb_per_sec} MB/s` : ''}
                        </div>
                      </div>
                      <GlassButton
                        size="sm"
                        variant="ghost"
                        onClick={() => deleteBenchmarkRun(b.id)}
                        title="Delete run"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </GlassButton>
                    </div>
                  ))}
                </div>
              </GlassCard>
            </div>
          )}
        </div>
      )}

      {/* =====================================================================
          10. SYSTEM DIAGNOSTICS (Evidence-Based Intelligence + PC DNA Report)
         ===================================================================== */}
      {category === 'diagnostics' && (
        <div className="space-y-4" data-testid="analyzer-diagnostics-panel">
          <GlassCard className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-2xl accent-pill flex items-center justify-center">
                <Stethoscope className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="nexus-heading-md">
                    System Intelligence — Evidence-Based Diagnostics
                  </h3>
                  {diagnostics && (
                    <StatusBadge
                      label={diagnostics.overall_status}
                      tone={
                        diagnostics.critical_count > 0
                          ? 'danger'
                          : diagnostics.warning_count > 0
                            ? 'warning'
                            : 'success'
                      }
                    />
                  )}
                </div>
                <p className="text-xs text-[var(--text-muted)] mt-0.5">
                  Every finding cites verified host metrics, explains the engineering impact, and provides concrete guidance.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <GlassButton
                size="sm"
                variant="secondary"
                disabled={diagLoading}
                onClick={loadDiagnostics}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${diagLoading ? 'animate-spin' : ''}`} />
                Re-Evaluate
              </GlassButton>
              <GlassButton
                size="sm"
                variant="primary"
                disabled={exportingDna !== null}
                onClick={() => exportPcDnaReport('html')}
              >
                <FileCode2 className="w-3.5 h-3.5" /> Export Branded PC DNA HTML
              </GlassButton>
            </div>
          </GlassCard>

          {diagnostics && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <TelemetryCard>
                  <div className="nexus-eyebrow">Healthy Checks</div>
                  <div className="nexus-metric-lg text-emerald-400 mt-1">
                    {diagnostics.healthy_count}
                  </div>
                </TelemetryCard>
                <TelemetryCard>
                  <div className="nexus-eyebrow">Info / Advisories</div>
                  <div className="nexus-metric-lg text-[var(--nexus-accent-ink)] mt-1">
                    {diagnostics.advisory_count}
                  </div>
                </TelemetryCard>
                <TelemetryCard>
                  <div className="nexus-eyebrow">Warnings</div>
                  <div className="nexus-metric-lg text-amber-400 mt-1">
                    {diagnostics.warning_count}
                  </div>
                </TelemetryCard>
                <TelemetryCard>
                  <div className="nexus-eyebrow">Critical Issues</div>
                  <div className="nexus-metric-lg text-rose-400 mt-1">
                    {diagnostics.critical_count}
                  </div>
                </TelemetryCard>
              </div>

              <div className="space-y-3">
                {diagnostics.findings.map((f) => {
                  const tone =
                    f.severity === 'critical'
                      ? 'danger'
                      : f.severity === 'warning'
                        ? 'warning'
                        : f.severity === 'healthy'
                          ? 'success'
                          : 'accent';
                  return (
                    <GlassCard key={f.id} className="space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          {f.severity === 'healthy' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : f.severity === 'warning' || f.severity === 'critical' ? (
                            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          ) : (
                            <Info className="w-4 h-4 text-[var(--nexus-accent-ink)] shrink-0" />
                          )}
                          <span className="font-semibold text-sm">{f.title}</span>
                        </div>
                        <div className="flex items-center gap-2">
                          <StatusBadge label={f.category} tone="neutral" />
                          <StatusBadge label={f.severity.toUpperCase()} tone={tone} />
                        </div>
                      </div>

                      <div className="solid-surface-subtle rounded-xl px-3.5 py-2 text-xs font-mono text-[var(--text-secondary)]">
                        Evidence: {f.evidence}
                      </div>

                      <p className="text-xs text-[var(--text-secondary)] leading-relaxed">
                        {f.explanation}
                      </p>

                      <div className="text-xs font-medium text-[var(--nexus-accent-ink)] flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 shrink-0" />
                        <span>Recommendation: {f.recommendation}</span>
                      </div>
                    </GlassCard>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
      </AnimatedTabViewport>

      <ConfirmDialog
        open={pendingToggle !== null}
        title={`${pendingToggle?.nextEnabled ? 'Enable' : 'Disable'} Startup Item?`}
        message={`Are you sure you want to ${
          pendingToggle?.nextEnabled ? 'enable' : 'disable'
        } "${pendingToggle?.entry.name}" from launching automatically at login?`}
        confirmLabel={pendingToggle?.nextEnabled ? 'Enable at Login' : 'Disable at Login'}
        danger={!pendingToggle?.nextEnabled}
        onConfirm={confirmStartupToggle}
        onCancel={() => setPendingToggle(null)}
      />
    </div>
  );
};
