/** Small shared helpers for motion: sizes that follow content, visibility, springs. */
import { Boat } from './sea';
import { flushSync } from 'react-dom';
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isCalm, isMotionDisabled } from '../utils/motion';
import { Pacer } from '../utils/pace';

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
    // The observer speaks for the first time in this same picture, right after the browser has laid the page out:
    // drawn at once then (flushSync), nothing is seen without its size, and nothing is laid out twice.
    let first = true;
    observer.current = new ResizeObserver(([e]) => {
      const to = () => apply(e.contentRect.width, e.contentRect.height);
      if (first) flushSync(to);
      else to();
      first = false;
    });
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);
  return [ref, size];
}

/**
 * Runs `frame` while the element can be seen and motion is allowed. Everything
 * that animates continuously goes through here, so a hidden window or a section
 * scrolled away costs nothing. `fps`: so many a second are enough; Infinity is
 * every picture of the screen.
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
    let onScreen = true;
    const pacer = new Pacer();
    const tick = (now: number) => {
      const wanted = typeof fpsRef.current === 'function' ? fpsRef.current() : fpsRef.current;
      const fps = isCalm() ? Math.min(30, wanted / 2) : wanted;
      const due = 1000 / fps;
      raf = 0;
      if (due > 30 || pacer.turn(now, fps)) frameRef.current(now);
      // A slow picture sleeps until it is due. Asking at every refresh of the
      // screen kept the whole window busy for nothing.
      if (due > 30) {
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

/** Writes a number so that each digit rolls to its place, like on an odometer. The text stays real text. */
export function roll(el: HTMLElement, text: string): void {
  if (el.dataset.is === text) return;
  el.dataset.is = text;
  const old = [...el.children] as HTMLElement[];
  const chars = [...text];
  // Matched from the first sign that is not a digit (or the end), so the units stay the units.
  const cut = (list: string[]) => { const i = list.findIndex((c) => !/\d/.test(c)); return i < 0 ? list.length : i; };
  const shift = cut(chars) - cut(old.map((o) => o.textContent ?? ''));
  let fresh = false;
  const next = chars.map((c, i) => {
    const digit = /\d/.test(c);
    const have = old[i - shift];
    if (have && (have.className === 'nx-digit') === digit) return have;
    fresh = true;
    const s = document.createElement('span');
    if (digit) {
      s.className = 'nx-digit';
      s.style.setProperty('--d', el.dataset.on ? '0' : c);
    }
    return s;
  });
  // Only what is really another sign is touched: a clock writes every second, and there are many on a page.
  const turned = next.filter((s, i) => s.textContent !== chars[i] && ((s.textContent = chars[i]), s.className));
  const first = !el.dataset.on;
  if (fresh || next.length !== old.length) el.replaceChildren(...next);
  el.dataset.on = '1';
  // A number that was not there before simply stands there: nothing rolls, nothing has to be measured.
  if (first || !turned.length) return;
  if (!turning.length) queueMicrotask(turn);
  turning.push(...turned);
  if (fresh) measured = true;
}
/** Every number that changed in this moment. A page has thirty of them: measured one by one, the browser laid it out thirty times. */
const turning: HTMLElement[] = [];
/** One of them has just come: it starts from its old place only if the page has been laid out with it. */
let measured = false;
function turn(): void {
  const all = turning.splice(0);
  if (measured && all.length) void all[0].offsetWidth;
  measured = false;
  for (const s of all) s.style.setProperty('--d', s.textContent!);
}

/**
 * A number whose digits roll to their new place. It is written straight into the page: a number
 * that counts must not re-render the page sixty times a second.
 */
export const AnimatedNumber: React.FC<{
  value: number | null | undefined;
  format?: (v: number) => string;
  placeholder?: string;
  className?: string;
}> = ({ value, format = (v) => String(Math.round(v)), placeholder = '—', className }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const text = value === null || value === undefined || !Number.isFinite(value) ? placeholder : format(value);
  useLayoutEffect(() => {
    if (ref.current) roll(ref.current, text);
  }, [text]);
  return <span ref={ref} className={`nx-roll ${className ?? ''}`} />;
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
      {value !== null && size >= 34 && pct > 3 && pct < 99 && <i className="sea-round" aria-hidden="true" style={{ transform: `rotate(${pct * 3.6}deg)` }}><Boat /></i>}
      {children !== undefined && <span className="nx-ring-body">{children}</span>}
    </span>
  );
};
