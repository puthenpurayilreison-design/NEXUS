/** Small shared helpers for motion: sizes that follow content, visibility, springs. */
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { easeOutCubic, isCalm, isMotionDisabled } from '../utils/motion';

/** Content box of an element, updated only when it really changes. */
export function useElementSize<T extends HTMLElement>(): [
  React.RefCallback<T>,
  { width: number; height: number },
] {
  const [size, setSize] = useState({ width: 0, height: 0 });
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((node: T | null) => {
    observer.current?.disconnect();
    if (!node) return;
    const apply = (w: number, h: number) =>
      setSize((prev) =>
        Math.abs(prev.width - w) < 0.5 && Math.abs(prev.height - h) < 0.5
          ? prev
          : { width: w, height: h }
      );
    const box = node.getBoundingClientRect();
    apply(node.clientWidth || box.width, node.clientHeight || box.height);
    observer.current = new ResizeObserver(([e]) =>
      apply(e.contentRect.width, e.contentRect.height)
    );
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, size];
}

/**
 * Runs `frame` while the element can be seen and motion is allowed. Everything
 * that animates continuously goes through here, so a hidden window or a section
 * scrolled away costs nothing.
 */
export function useFrameLoop(
  target: React.RefObject<Element | null>,
  frame: (now: number) => void,
  options: { fps?: number | (() => number); enabled?: boolean } = {}
): void {
  const { fps = 30, enabled = true } = options;
  const fpsRef = useRef(fps);
  fpsRef.current = fps;
  const frameRef = useRef(frame);
  frameRef.current = frame;
  useEffect(() => {
    const el = target.current;
    if (!el || !enabled) return undefined;
    let raf = 0;
    let nap = 0;
    let last = 0;
    let onScreen = true;
    const gap = () => {
      const wanted = typeof fpsRef.current === 'function' ? fpsRef.current() : fpsRef.current;
      return 1000 / (isCalm() ? wanted / 2 : wanted);
    };
    const tick = (now: number) => {
      const due = gap();
      if (now - last < due - 2) {
        raf = requestAnimationFrame(tick);
        return;
      }
      last = now;
      frameRef.current(now);
      // A slow picture sleeps until it is due. Asking at every refresh of the
      // screen kept the whole window busy for nothing.
      if (due > 30) {
        raf = 0;
        nap = window.setTimeout(() => {
          nap = 0;
          raf = requestAnimationFrame(tick);
        }, due - 12);
      } else raf = requestAnimationFrame(tick);
    };
    const stop = () => {
      window.clearTimeout(nap);
      cancelAnimationFrame(raf);
      nap = 0;
      raf = 0;
    };
    const sync = () => {
      const run = onScreen && !document.hidden && !isMotionDisabled();
      if (run && !raf && !nap) raf = requestAnimationFrame(tick);
      else if (!run) stop();
    };
    const io = new IntersectionObserver(([e]) => {
      onScreen = e.isIntersecting;
      sync();
    });
    io.observe(el);
    const mo = new MutationObserver(sync);
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-user-motion-off'],
    });
    document.addEventListener('visibilitychange', sync);
    sync();
    return () => {
      io.disconnect();
      mo.disconnect();
      document.removeEventListener('visibilitychange', sync);
      stop();
    };
  }, [target, enabled]);
}

/**
 * A number that glides to its next value. It writes to the DOM directly: a tile
 * that counts must not re-render the page sixty times a second.
 */
export const AnimatedNumber: React.FC<{
  value: number | null | undefined;
  format?: (v: number) => string;
  placeholder?: string;
  className?: string;
  durationMs?: number;
}> = ({ value, format = (v) => String(Math.round(v)), placeholder = '—', className, durationMs = 700 }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const shown = useRef<number | null>(null);
  const formatRef = useRef(format);
  formatRef.current = format;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    if (value === null || value === undefined || !Number.isFinite(value)) {
      shown.current = null;
      el.textContent = placeholder;
      return undefined;
    }
    const from = shown.current ?? (isMotionDisabled() ? value : 0);
    const put = (v: number) => {
      shown.current = v;
      const t = formatRef.current(v);
      if (el.textContent !== t) el.textContent = t;
    };
    if (isMotionDisabled() || document.hidden || Math.abs(value - from) < 1e-6) {
      put(value);
      return undefined;
    }
    let raf = 0;
    const start = performance.now();
    const step = (now: number) => {
      const t = Math.min(1, (now - start) / durationMs);
      put(from + (value - from) * easeOutCubic(t));
      if (t < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, placeholder, durationMs]);
  return (
    <span ref={ref} className={className}>
      {value === null || value === undefined ? placeholder : undefined}
    </span>
  );
};

/** Circular progress. `null` means "working, but nothing measures it". */
export const ProgressRing: React.FC<{
  value: number | null;
  size?: number;
  stroke?: number;
  color?: string;
  className?: string;
  children?: React.ReactNode;
  label?: string;
}> = ({ value, size = 36, stroke = 3, color = 'var(--nexus-accent)', className = '', children, label }) => {
  const r = (size - stroke) / 2;
  const len = 2 * Math.PI * r;
  const pct = value === null ? 28 : Math.min(100, Math.max(0, value));
  return (
    <span
      className={`nx-ring ${value === null ? 'nx-ring-busy' : ''} ${className}`}
      style={{ width: size, height: size }}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(pct)}
    >
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--nx-track)" strokeWidth={stroke} />
        <circle
          className="nx-ring-value"
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={color}
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={len}
          strokeDashoffset={len * (1 - pct / 100)}
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      </svg>
      {children !== undefined && <span className="nx-ring-body">{children}</span>}
    </span>
  );
};
