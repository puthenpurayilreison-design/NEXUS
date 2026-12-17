import React, { useEffect, useRef, useState } from 'react';
import { PEOPLE, type Who } from '../content/credits';
import { isMotionDisabled } from '../utils/motion';

/**
 * The icons of the credits answer the hand: they grow when it comes near, like a
 * Dock, lean towards it, give way when pressed and turn over when let go. The
 * lights of CreditsShow gather around the one that is nearest.
 */

/** Where the lights should gather. Written here, read by CreditsShow. */
export interface Call { x: number; y: number; r: number; power: number; burst: number }
export const noCall = (): Call => ({ x: 0, y: 0, r: 30, power: 0, burst: -9 });

export const Face: React.FC<{ who: Who; large?: boolean }> = ({ who, large }) => {
  const [turns, setTurns] = useState(0);
  return (
    <span className="cr-face" data-who={who} data-large={large || undefined} onClick={() => setTurns((n) => n + 1)}>
      <span className="cr-tile">
        <span key={turns} data-turn={turns > 0 || undefined}><img src={PEOPLE[who].logo} alt="" draggable={false} /></span>
      </span>
      {turns > 0 && <i key={turns} aria-hidden="true" />}
    </span>
  );
};

interface Spring { v: number; speed: number }
const go = (s: Spring, to: number, stiff: number, damp: number, dt: number) => {
  s.speed += ((to - s.v) * stiff - s.speed * damp) * dt;
  s.v += s.speed * dt;
  return Math.abs(to - s.v) > 0.0008 || Math.abs(s.speed) > 0.004;
};

/** Moves every `.cr-face` inside `box`. Sleeps as soon as all of them are still. */
export function useDock(box: React.RefObject<HTMLElement>, call: React.MutableRefObject<Call>, on: boolean, key: string): void {
  const last = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el || !on || isMotionDisabled()) return undefined;
    type One = { el: HTMLElement; tile: HTMLElement; size: Spring; rx: Spring; ry: Spring; lift: Spring };
    const still0 = (): Spring => ({ v: 0, speed: 0 });
    let all: One[] = [];
    // One part of the film leaves before the next comes in: look again when the icons are others.
    const look = () => {
      const now = [...el.querySelectorAll<HTMLElement>('.cr-face')];
      if (now.length === all.length && now.every((f, i) => f === all[i].el)) return;
      all = now.map((f) => ({ el: f, tile: f.querySelector<HTMLElement>('.cr-tile')!, size: { v: 1, speed: 0 }, rx: still0(), ry: still0(), lift: still0() }));
    };
    let raf = 0;
    let before = 0;
    let down: One | null = null;
    const tick = (now: number) => {
      const dt = Math.min(0.032, before ? (now - before) / 1000 : 0.016);
      before = now;
      const at = last.current;
      let busy = false;
      let best: { o: One; near: number; x: number; y: number; r: number } | null = null;
      for (const o of all) {
        const b = o.el.getBoundingClientRect();
        const x = b.left + b.width / 2;
        const y = b.top + b.height / 2;
        const dx = at ? at.x - x : 0;
        const dy = at ? at.y - y : 0;
        const reach = b.width * 2.1 + 40;
        const near = at ? Math.max(0, 1 - Math.hypot(dx, dy * 1.25) / reach) : 0;
        const f = near * near * (3 - 2 * near);
        const big = b.width > 80 ? 0.16 : 0.46;
        const two = [0, 1].map(() => dt / 2);
        for (const h of two) {
          busy = go(o.size, (1 + big * f) * (down === o ? 0.82 : 1), 420, 24, h) || busy;
          busy = go(o.lift, -f * b.width * 0.12, 420, 26, h) || busy;
          busy = go(o.rx, Math.max(-1, Math.min(1, dy / (b.width * 0.7))) * -17 * f, 300, 22, h) || busy;
          busy = go(o.ry, Math.max(-1, Math.min(1, dx / (b.width * 0.7))) * 20 * f, 300, 22, h) || busy;
        }
        o.tile.style.transform = `perspective(${Math.round(b.width * 6)}px) translateY(${o.lift.v.toFixed(2)}px) rotateX(${o.rx.v.toFixed(2)}deg) rotateY(${o.ry.v.toFixed(2)}deg) scale(${o.size.v.toFixed(4)})`;
        o.tile.style.setProperty('--gx', `${(50 + (dx / b.width) * 60).toFixed(1)}%`);
        o.tile.style.setProperty('--gy', `${(50 + (dy / b.width) * 60).toFixed(1)}%`);
        o.tile.style.setProperty('--lit', f.toFixed(3));
        if (near > (best?.near ?? 0.45)) best = { o, near, x, y: y + o.lift.v, r: (b.width / 2) * o.size.v };
      }
      const c = call.current;
      if (best) { c.x = best.x; c.y = best.y; c.r = best.r; c.power = Math.min(1, (best.near - 0.45) / 0.25); } else c.power = 0;
      if (busy) raf = requestAnimationFrame(tick);
      else { raf = 0; before = 0; }
    };
    const wake = () => { look(); if (!raf) raf = requestAnimationFrame(tick); };
    const move = (e: PointerEvent) => { last.current = { x: e.clientX, y: e.clientY }; wake(); };
    const leave = () => { last.current = null; down = null; wake(); };
    const press = (e: PointerEvent) => { down = all.find((o) => o.el.contains(e.target as Node)) ?? null; wake(); };
    const free = () => {
      if (down) { down.size.speed += 5; call.current.burst = performance.now(); }
      down = null;
      wake();
    };
    const root = el.closest<HTMLElement>('.cr') ?? el;
    root.addEventListener('pointermove', move, { passive: true });
    root.addEventListener('pointerleave', leave);
    root.addEventListener('pointerdown', press);
    window.addEventListener('pointerup', free);
    return () => {
      cancelAnimationFrame(raf);
      root.removeEventListener('pointermove', move);
      root.removeEventListener('pointerleave', leave);
      root.removeEventListener('pointerdown', press);
      window.removeEventListener('pointerup', free);
      call.current.power = 0;
    };
  }, [box, call, on, key]);
}
