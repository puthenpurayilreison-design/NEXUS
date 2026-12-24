/** PC Analyzer, Live: the computer as a map that moves with its readings (liveMap.ts), and the programs in words beside it. */
import React, { useEffect, useRef, useState } from 'react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { isCalm, isMotionDisabled } from '../../utils/motion';
import { Pacer } from '../../utils/pace';
import { programName, tidyModel } from '../../utils/hardware';
import { LiveMap, type Bubble } from './liveMap';
import { Stuck } from './ProgramSheet';

const pct = (v: number) => `${v < 9.95 ? v.toFixed(1) : Math.round(v)}%`;

export const Live: React.FC<{ s: FullSystemSnapshot; onProgram: (name: string) => void }> = ({ s, onProgram }) => {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), map = useRef<LiveMap | null>(null);
  const [tip, setTip] = useState<{ b: Bubble; x: number; y: number } | null>(null), [hot, setHot] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current, c = canvas.current;
    if (!el || !c) return undefined;
    const m = (map.current = new LiveMap(c));
    let raf = 0, last = 0;
    const fit = () => {
      m.resize(el.clientWidth, el.clientHeight);
      if (isMotionDisabled()) m.frame(0);
    };
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    fit();
    const mo = new MutationObserver(() => {
      m.paintTones();
      if (isMotionDisabled()) m.frame(0);
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-nexus-theme'] });
    // Sixty pictures a second, at even steps of this screen; ten when nobody is there, none when it is hidden.
    const pacer = new Pacer();
    const run = (now: number) => {
      raf = requestAnimationFrame(run);
      if (isMotionDisabled() || document.hidden || !pacer.turn(now, isCalm() ? 10 : 60)) return;
      const from = performance.now(), gap = last ? now - last : pacer.due;
      last = now;
      m.frame(Math.min(0.1, gap / 1000));
      pacer.drew(performance.now() - from, null);
    };
    raf = requestAnimationFrame(run);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      mo.disconnect();
      map.current = null;
    };
  }, []);
  useEffect(() => {
    map.current?.read(s);
    if (isMotionDisabled()) map.current?.frame(0);
  }, [s]);
  useEffect(() => {
    if (!map.current) return;
    map.current.hot = hot;
    if (isMotionDisabled()) map.current.frame(0);
  }, [hot]);
  const list = [...s.top_processes].sort((a, b) => Number(b.stuck ?? false) - Number(a.stuck ?? false) || b.cpu_pct - a.cpu_pct || b.memory_bytes - a.memory_bytes).slice(0, 12);
  return (
    <section className="nx-card pc-live" data-testid="analyzer-live">
      <div className="pc-live-head">
        <h3>{tidyModel(s.cpu.model)}</h3>
        <p>Large is much memory, near the middle is much work. The rings are the last two minutes of every thread.</p>
      </div>
      <div
        ref={box}
        className="pc-live-map"
        onPointerMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, b = map.current?.find(x, y) ?? null;
          setHot(b?.name ?? null);
          setTip(b ? { b, x: Math.max(90, Math.min(r.width - 90, b.x)), y: b.y - b.r } : null);
        }}
        onPointerLeave={() => (setHot(null), setTip(null))}
        onClick={() => hot && onProgram(hot)}
        data-hot={hot ? '' : undefined}
      >
        <canvas ref={canvas} role="img" aria-label={`Processor at ${Math.round(s.cpu.global_usage_pct)}%, memory at ${Math.round(s.memory.usage_pct)}%. The programs are in the list below.`} />
        {tip && <output className="pc-live-tip" style={{ left: tip.x, top: tip.y }} data-below={tip.y < 70 || undefined}><strong>{tip.b.label}</strong><span>{pct(tip.b.cpu)} of the processor</span><span>{formatBytes(tip.b.bytes)}{tip.b.count > 1 ? `, ${tip.b.count} processes` : ''}</span></output>}
      </div>
      <ul className="pc-live-list" aria-label="Programs">
        {list.map((p) => (
          <li key={p.name}>
            <button type="button" aria-pressed={hot === p.name} onPointerEnter={() => setHot(p.name)} onPointerLeave={() => setHot(null)} onFocus={() => setHot(p.name)} onBlur={() => setHot(null)} title="Close or end it" onClick={() => onProgram(p.name)}>
              <strong>{programName(p.name)}{p.stuck && <Stuck />}</strong><span>{pct(p.cpu_pct)}</span><small>{formatBytes(p.memory_bytes, 0)}</small>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
};
