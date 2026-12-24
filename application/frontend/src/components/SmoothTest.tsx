/** The smoothness test: about fifteen seconds in which NEXUS moves as it does every day, and every picture is counted. */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Clapperboard, Hourglass, Minimize2, RefreshCw, Square } from 'lucide-react';
import type { ModuleId } from '../types/nexus';
import { cardOf } from '../utils/card';
import { nexusRpc } from '../api/client';
import { onBattery } from '../utils/power';
import { count, keep, named, rhythm, type Part, type Smooth } from '../utils/smooth';
import { Tool3D } from '../tool3d/Tool3D';
import '../styles/smooth.css';

type Step = 'still' | Part['id'];
const SAYS: Record<Step, string> = { still: 'Looking at your screen', scroll: 'A long list', glass: 'Windows and glass', depth: 'A picture in 3D', pages: 'From one tool to another' };
const STEPS = Object.keys(SAYS) as Step[];
const TOUR: ModuleId[] = ['converter', 'count', 'analyzer', 'vault', 'home'];
const ICONS = [Clapperboard, Bot, Hourglass, RefreshCw, Minimize2], TILES = ['media', 'ai', 'count', 'converter', 'compressor'];
const ROWS = Array.from({ length: 180 }, (_, i) => i), PANES = [0, 1, 2, 3, 4];
const IDLE = { mode: 'work' as const, progress: 0.6, left: null, ext: 'mp4', color: '#f2a33a' };
const frame = () => new Promise<number>((ok) => requestAnimationFrame(ok));
const pause = (ms: number) => new Promise<void>((ok) => window.setTimeout(ok, ms));

export const SmoothTest: React.FC<{ onNavigate: (m: ModuleId) => void; theme: string; onEnd: (done: boolean) => void }> = ({ onNavigate, theme, onEnd }) => {
  const [step, setStep] = useState<Step>('still'), list = useRef<HTMLDivElement>(null), panes = useRef<HTMLDivElement>(null);
  const go = useRef({ onNavigate, onEnd, theme });
  go.current = { onNavigate, onEnd, theme };

  useEffect(() => {
    let off = false;
    const stop = () => { off = true; };
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); stop(); } };
    const hidden = () => document.hidden && stop();
    window.addEventListener('keydown', key, true);
    window.addEventListener('nexus-smooth-stop', stop);
    document.addEventListener('visibilitychange', hidden);
    /** Every wait between two pictures for so long, while `move` does its part of each. */
    const watch = async (ms: number, move?: (t: number, dt: number) => void): Promise<number[]> => {
      const gaps: number[] = [], from = await frame();
      let last = from;
      while (!off && last - from < ms) {
        const now = await frame();
        gaps.push(now - last);
        move?.((now - from) / 1000, (now - last) / 1000);
        last = now;
      }
      return gaps;
    };
    void (async () => {
      const parts: Part[] = [];
      const told = nexusRpc<{ screens: { here: boolean; main: boolean; hz: number }[] }>('screens').then(({ screens: l }) => (l.find((x) => x.here) ?? l.find((x) => x.main))?.hz ?? 0, () => 0);
      await pause(500);
      // What Windows says of the screen comes first: a window that is late even when nothing moves would call itself smooth.
      const given = named(rhythm(await watch(900))), hz = Math.max(given, named((await told) || given));
      if (off) return go.current.onEnd(false);

      setStep('scroll');
      await pause(260);
      const box = list.current;
      let at = 0;
      parts.push(count('scroll', await watch(2600, (_t, dt) => { at += 1500 * dt; if (box) box.scrollTop = at; }), hz));

      if (!off) setStep('glass');
      await pause(260);
      const glass = Array.from(panes.current?.children ?? []) as HTMLElement[];
      parts.push(count('glass', await watch(2600, (t) => glass.forEach((g, i) => { g.style.transform = `translate3d(${(Math.sin(t * 1.7 + i * 1.3) * 26).toFixed(2)}vw, ${(Math.cos(t * 1.3 + i * 0.9) * 20).toFixed(2)}vh, 0) scale(${(1 + Math.sin(t * 2.1 + i) * 0.06).toFixed(3)})`; })), hz));

      if (!off) setStep('depth');
      // The first pictures of a 3D scene are spent on making it.
      await pause(1700);
      parts.push(count('depth', await watch(2400), hz));

      if (!off) setStep('pages');
      const gaps: number[] = [];
      for (const id of TOUR) {
        if (off) break;
        go.current.onNavigate(id);
        gaps.push(...(await watch(900)));
      }
      parts.push(count('pages', gaps, hz));
      if (off) return go.current.onEnd(false);
      const { name, byProcessor } = cardOf();
      const s: Smooth = { at: Date.now(), hz, given, parts, card: name, byProcessor, battery: onBattery(), theme: go.current.theme, size: `${window.innerWidth} × ${window.innerHeight}, ${Math.round(window.devicePixelRatio * 100)}%` };
      keep(s);
      return go.current.onEnd(true);
    })();
    return () => {
      off = true;
      window.removeEventListener('keydown', key, true);
      window.removeEventListener('nexus-smooth-stop', stop);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  const n = STEPS.indexOf(step);
  return createPortal(
    <div className="smt" data-step={step} data-testid="smooth-test">
      {step !== 'pages' && (
        <div className="smt-stage" aria-hidden="true">
          {(step === 'scroll' || step === 'glass') && (
            <div className="smt-list" ref={list}>
              {ROWS.map((i) => { const Icon = ICONS[i % 5]; return <div key={i} className="smt-row nexus-card-standard"><i className="nx-tile" data-tool={TILES[i % 5]}><Icon /></i><span><strong>{['A film of the sea', 'Notes of the third chapter', 'Photos from the lighthouse', 'The song of the morning', 'A list for the week'][i % 5]}</strong><small>{(i * 37) % 900 + 12} MB, {i + 1} of {ROWS.length}</small></span><em>{['Finished', 'In the queue', 'Yesterday'][i % 3]}</em></div>; })}
            </div>
          )}
          {step === 'glass' && <div className="smt-panes" ref={panes}>{PANES.map((i) => <div key={i} className="smt-pane nexus-floating-surface"><strong>Window {i + 1}</strong><p>What lies behind it is seen through the glass.</p></div>)}</div>}
          {step === 'depth' && <Tool3D id="press" data={IDLE} className="smt-depth" />}
        </div>
      )}
      <div className="smt-bar nexus-floating-surface" role="status">
        <span className="smt-dots" aria-hidden="true">{STEPS.map((s, i) => <i key={s} data-on={i <= n || undefined} />)}</span>
        <p><strong>{SAYS[step]}</strong><small>Leave the mouse for a moment</small></p>
        <button type="button" className="rw-btn" data-testid="smooth-stop" onClick={() => window.dispatchEvent(new Event('nexus-smooth-stop'))}><Square size={13} /> Stop</button>
      </div>
    </div>,
    document.body
  );
};
