import React, { useEffect, useRef, useState } from 'react';
import type { ToolData, ToolId, ToolWorld } from './list';
import { TOOL_WORLDS } from './list';
import { isCalm, isMotionDisabled } from '../utils/motion';
import { drawnByProcessor, webgl2Available } from '../livingArt/nvt/nvt3d/nvt3dEngine';

/**
 * A 3D picture that shows what a tool is doing, from its real numbers.
 *
 * Until it is ready, with motion off, without 3D, or on a computer too slow for it, the flat
 * picture given as children stays. Only one of these draws at a time: the last one opened. It
 * stops when it is out of sight, when the window is hidden, and when nothing in it moves.
 */
let owner: symbol | null = null;
const waiting = new Set<() => void>();
const claim = (me: symbol): void => {
  owner = me;
  for (const f of waiting) f();
};
/** This computer was too slow for one: no more of them until NEXUS is opened again. */
let tooSlow = false;

/** The tests have no graphics card and still want to see it. */
const askedFor = (): boolean => {
  try {
    return localStorage.getItem('nexus.tool3d') === 'always';
  } catch {
    return false;
  }
};
export const tool3dWorks = (): boolean => !tooSlow && !isMotionDisabled() && webgl2Available() && (!drawnByProcessor() || askedFor());

interface Props<K extends ToolId> {
  id: K;
  data: ToolData[K];
  className?: string;
  testId?: string;
  /** what the flat picture is */
  children?: React.ReactNode;
  onReady?: (on: boolean) => void;
}

export function Tool3D<K extends ToolId>({ id, data, className = '', testId, children, onReady }: Props<K>): React.ReactElement {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(data);
  live.current = data;
  const wake = useRef<() => void>(() => undefined);
  const ready = useRef(onReady);
  ready.current = onReady;
  const [on, setOn] = useState(false);
  const [works] = useState(tool3dWorks);

  useEffect(() => {
    const cv = canvas.current, el = box.current;
    if (!works || !cv || !el) return undefined;
    const me = Symbol(id);
    claim(me);
    let over = false, raf = 0, last = 0, t = 0, seen = true, slow = 0, frames = 0;
    let end = (): void => undefined;
    const p = { x: 0, y: 0, tx: 0, ty: 0, inside: false };
    void (async () => {
      const [THREE, { makeKit }, { default: build }] = await Promise.all([import('three'), import('../livingArt/worlds/kit'), TOOL_WORLDS[id]()]);
      if (over) return;
      const renderer = new THREE.WebGLRenderer({ canvas: cv, alpha: true, antialias: true, powerPreference: 'low-power' });
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      const kit = makeKit(THREE, renderer, 'medium', 11);
      const lost = (e: Event): void => {
        e.preventDefault();
        over = true;
        setOn(false);
        ready.current?.(false);
      };
      cv.addEventListener('webglcontextlost', lost);
      end = () => {
        cv.removeEventListener('webglcontextlost', lost);
        kit.close();
        renderer.dispose();
        renderer.forceContextLoss();
      };
      const world = (await build(kit, live.current)) as ToolWorld<ToolData[K]>;
      if (over) {
        end();
        return;
      }
      renderer.toneMappingExposure = world.exposure ?? 1;
      if (world.plain) renderer.toneMapping = THREE.NoToneMapping;
      const fit = (): void => {
        const w = el.clientWidth, h = el.clientHeight;
        if (w < 8 || h < 8) return;
        renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        renderer.setSize(w, h, false);
        world.camera.aspect = w / h;
        world.camera.updateProjectionMatrix();
        world.resize?.(w, h);
      };
      const frame = (now: number): void => {
        raf = 0;
        if (over || owner !== me || !seen || document.hidden) return;
        const raw = last ? (now - last) / 1000 : 1 / 60;
        // A fast screen asks more often than the eye needs; a calm app half as often again.
        if (last && raw < (isCalm() && live.current ? 1 / 32 : 1 / 64)) {
          raf = requestAnimationFrame(frame);
          return;
        }
        last = now;
        const dt = Math.min(0.05, raw);
        t += dt;
        frames += 1;
        // Under 16 pictures a second for two and a half seconds: this computer has better things to do.
        if (frames > 4) slow = raw > 0.06 ? slow + raw : Math.max(0, slow - raw * 2);
        if (slow > 2.5) {
          tooSlow = true;
          el.dataset.why = 'slow';
          over = true;
          setOn(false);
          ready.current?.(false);
          return;
        }
        const k = 1 - Math.exp(-7 * dt);
        p.x += (p.tx - p.x) * k;
        p.y += (p.ty - p.y) * k;
        const go = world.update({ dt, t, px: p.x, py: p.y, inside: p.inside, light: document.documentElement.dataset.theme === 'light' }, live.current);
        renderer.render(world.scene, world.camera);
        const still = Math.abs(p.tx - p.x) + Math.abs(p.ty - p.y) < 0.004;
        if (go || !still) raf = requestAnimationFrame(frame);
      };
      const start = (): void => {
        if (raf || over) return;
        last = 0;
        raf = requestAnimationFrame(frame);
      };
      wake.current = start;
      const move = (e: PointerEvent): void => {
        const r = el.getBoundingClientRect();
        p.tx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width) * 2 - 1));
        p.ty = Math.max(-1, Math.min(1, 1 - ((e.clientY - r.top) / r.height) * 2));
        p.inside = true;
        start();
      };
      const out = (): void => {
        p.tx = p.ty = 0;
        p.inside = false;
        start();
      };
      const press = (): void => {
        world.click?.(p.tx, p.ty);
        start();
      };
      el.addEventListener('pointermove', move, { passive: true });
      el.addEventListener('pointerleave', out);
      el.addEventListener('pointerdown', press);
      const ro = new ResizeObserver(() => {
        fit();
        start();
      });
      ro.observe(el);
      const io = new IntersectionObserver(([x]) => {
        seen = x.isIntersecting;
        if (seen) start();
      });
      io.observe(el);
      const mo = new MutationObserver(start);
      mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-nexus-theme'] });
      document.addEventListener('visibilitychange', start);
      waiting.add(start);
      const free = end;
      end = () => {
        cancelAnimationFrame(raf);
        ro.disconnect();
        io.disconnect();
        mo.disconnect();
        waiting.delete(start);
        document.removeEventListener('visibilitychange', start);
        el.removeEventListener('pointermove', move);
        el.removeEventListener('pointerleave', out);
        el.removeEventListener('pointerdown', press);
        free();
      };
      fit();
      world.update({ dt: 0, t: 0, px: 0, py: 0, inside: false, light: document.documentElement.dataset.theme === 'light' }, live.current);
      if (renderer.extensions.has('KHR_parallel_shader_compile')) await renderer.compileAsync(world.scene, world.camera).catch(() => undefined);
      if (over) return;
      renderer.render(world.scene, world.camera);
      setOn(true);
      ready.current?.(true);
      start();
    })().catch((e) => {
      console.warn('3D picture', id, e);
      setOn(false);
      ready.current?.(false);
    });
    return () => {
      over = true;
      wake.current = () => undefined;
      end();
      if (owner === me) owner = null;
    };
  }, [id, works]);
  useEffect(() => wake.current(), [data]);

  return (
    <div ref={box} className={`t3 ${className}`} data-on={on} data-testid={testId} data-tool3d={id}>
      {!on && children}
      {works && <canvas ref={canvas} aria-hidden="true" />}
    </div>
  );
}
