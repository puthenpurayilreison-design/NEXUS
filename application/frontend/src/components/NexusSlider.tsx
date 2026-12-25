/**
 * NexusSlider (r28) — the shared continuous-slider architecture.
 *
 * One measured-geometry engine, six visual identities selected by purpose:
 *   mechanical  — engineering controls (opacity/angle/scale): clean rail,
 *                 device-pixel-snapped, optional center mark.
 *   precision   — small discrete ranges: rendered tick rail, step-snapped.
 *   energy      — inference/flow controls (AI temperature): flowing gradient
 *                 fill + shimmer that runs ONLY while interacting (paused at
 *                 idle — no permanent animation loop).
 *   crystal     — fidelity controls (encoder quality): translucent optical
 *                 thumb with specular highlight (the only blur-bearing
 *                 variant; stripped to matte under the gold theme).
 *   cinematic   — media timelines: buffered-range underlay behind the
 *                 progress fill, wired to real HTMLMediaElement state.
 *   waveform    — volume levels: bar-scale UI driven by the actual level.
 *
 * Geometry (no guesswork): the track rect is measured via ResizeObserver.
 * With thumb diameter T, the thumb center travels pad→trackW-pad where
 * pad = T/2, i.e. center_x = pad + t·(trackW − T) for normalized t. The
 * progress fill ends exactly at the thumb center by construction, and both
 * are snapped to the device-pixel grid whenever the value settles.
 *
 * Interaction: unified Pointer Events (mouse/touch/pen) with capture,
 * rAF-coalesced drag (direct DOM writes — zero React re-render per frame),
 * full keyboard model (arrows ±step, Shift ×10, PageUp/Down ×10 steps,
 * Home/End) and correct slider ARIA. Honors the app-wide zero-motion flag
 * (isMotionDisabled). No loops, observers or
 * listeners survive unmount.
 */
import React, {
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { isMotionDisabled } from './GlassUI';
import { liquidRef } from '../utils/liquid';

const drop = liquidRef({ edge: 12, bend: 20, blur: 0.2, always: true });

export type NexusSliderVariant =
  | 'mechanical'
  | 'precision'
  | 'energy'
  | 'crystal'
  | 'cinematic'
  | 'waveform';

const THUMB_PX = { md: 18, sm: 14 } as const;
const WAVEFORM_BARS = 12;
const WAVEFORM_HEIGHTS = [30, 42, 55, 68, 80, 92, 100, 100, 92, 80, 68, 55];

export interface NexusSliderProps {
  min: number;
  max: number;
  step: number;
  value: number;
  onChange: (next: number) => void;
  variant?: NexusSliderVariant;
  ariaLabel: string;
  /** Human-readable value for aria-valuetext (defaults to the raw value). */
  formatValue?: (v: number) => string;
  /** precision variant: number of discrete tick stops rendered on the rail. */
  ticks?: number;
  /** mechanical variant: render a notch at the range midpoint. */
  centerMark?: boolean;
  /** cinematic variant: buffered fraction (0..1) drawn behind the fill. */
  buffered?: number;
  /** Drag lifecycle — MediaTransport seeks only between these callbacks. */
  onScrubStart?: () => void;
  onScrubEnd?: (finalValue: number) => void;
  disabled?: boolean;
  size?: 'md' | 'sm';
  testId?: string;
  className?: string;
}

function snapToStep(raw: number, min: number, max: number, step: number): number {
  const clamped = Math.min(max, Math.max(min, raw));
  const snapped = Math.round((clamped - min) / step) * step + min;
  // Guard float drift (0.30000000000000004-style) before clamping back.
  return Math.min(max, Math.max(min, Number(snapped.toFixed(10))));
}

export const NexusSlider: React.FC<NexusSliderProps> = ({
  min,
  max,
  step,
  value,
  onChange,
  variant = 'mechanical',
  ariaLabel,
  formatValue,
  ticks,
  centerMark = false,
  buffered,
  onScrubStart,
  onScrubEnd,
  disabled = false,
  size = 'md',
  testId,
  className = '',
}) => {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);
  const bufferedRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLDivElement | null>(null);
  const barRefs = useRef<HTMLSpanElement[]>([]);

  const geomRef = useRef({ railW: 0, pad: THUMB_PX[size] / 2 });
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    clientX: 0,
    trackRect: null as DOMRect | null,
    raf: 0,
  });
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const onScrubStartRef = useRef(onScrubStart);
  const onScrubEndRef = useRef(onScrubEnd);
  const lastCommittedRef = useRef(value);
  const [dragging, setDragging] = useState(false);
  valueRef.current = value;
  onChangeRef.current = onChange;
  onScrubStartRef.current = onScrubStart;
  onScrubEndRef.current = onScrubEnd;

  const thumb = THUMB_PX[size];

  /** Map a normalized 0..1 value to committed slider value (step-aware). */
  const normToValue = useCallback(
    (t: number) => snapToStep(min + t * (max - min), min, max, step),
    [min, max, step]
  );

  /** Direct DOM paint — the only place styles are written. */
  const paint = useCallback(
    (v: number) => {
      const { railW, pad } = geomRef.current;
      const t = max === min ? 0 : (v - min) / (max - min);
      const centerX = pad + t * railW;
      const dpr = window.devicePixelRatio || 1;
      if (fillRef.current) {
        fillRef.current.style.width = `${Math.round(centerX * dpr) / dpr}px`;
      }
      if (bufferedRef.current) {
        const b = Math.min(1, Math.max(0, buffered ?? 0));
        bufferedRef.current.style.width = `${Math.round((pad + b * railW) * dpr) / dpr}px`;
      }
      if (thumbRef.current) {
        const x = Math.round(t * railW * dpr) / dpr;
        thumbRef.current.style.transform = `translate3d(${x}px, 0, 0)`;
      }
      // Waveform bars: light every bar at or below the current level.
      const filled = Math.round(t * WAVEFORM_BARS);
      for (let i = 0; i < barRefs.current.length; i += 1) {
        barRefs.current[i]?.classList.toggle('nxsl-bar--on', i < filled);
      }
    },
    [buffered, max, min]
  );

  const measure = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const w = track.clientWidth;
    const pad = thumb / 2;
    geomRef.current = { railW: Math.max(0, w - thumb), pad };
  }, [thumb]);

  const commit = useCallback(
    (v: number) => {
      if (v !== lastCommittedRef.current) {
        lastCommittedRef.current = v;
        onChangeRef.current(v);
      }
    },
    []
  );

  // Measure + paint on mount, resizes and every external value/prop change.
  useLayoutEffect(() => {
    measure();
    paint(value);
    const track = trackRef.current;
    if (!track) return undefined;
    const ro = new ResizeObserver(() => {
      measure();
      paint(valueRef.current);
    });
    ro.observe(track);
    return () => ro.disconnect();
  }, [measure, paint, value]);

  const valueFromClientX = useCallback(
    (clientX: number) => {
      const rect = dragRef.current.trackRect;
      if (!rect) return valueRef.current;
      const { railW, pad } = geomRef.current;
      const t = railW > 0 ? (clientX - rect.left - pad) / railW : 0;
      return normToValue(Math.min(1, Math.max(0, t)));
    },
    [normToValue]
  );

  const dragFrame = useCallback(() => {
    const d = dragRef.current;
    d.raf = 0;
    if (!d.active) return;
    const v = valueFromClientX(d.clientX);
    paint(v);
    commit(v);
  }, [commit, paint, valueFromClientX]);

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    const track = trackRef.current;
    if (!track) return;
    measure();
    const d = dragRef.current;
    d.active = true;
    d.pointerId = e.pointerId;
    d.clientX = e.clientX;
    d.trackRect = track.getBoundingClientRect();
    try {
      rootRef.current?.setPointerCapture(e.pointerId);
    } catch {
      /* capture optional */
    }
    setDragging(true);
    onScrubStartRef.current?.();
    if (!dragRef.current.raf) {
      dragRef.current.raf = window.requestAnimationFrame(dragFrame);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || e.pointerId !== d.pointerId) return;
    d.clientX = e.clientX;
    if (!d.raf) {
      d.raf = window.requestAnimationFrame(dragFrame);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragRef.current;
    if (!d.active || e.pointerId !== d.pointerId) return;
    d.active = false;
    if (d.raf) {
      window.cancelAnimationFrame(d.raf);
      d.raf = 0;
    }
    try {
      rootRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    const v = valueFromClientX(e.type === 'pointercancel' ? d.clientX : e.clientX);
    paint(v);
    commit(v);
    setDragging(false);
    onScrubEndRef.current?.(v);
    rootRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const v = valueRef.current;
    let next: number | null = null;
    const big = Math.max(step * 10, (max - min) / 10);
    switch (e.key) {
      case 'ArrowRight':
      case 'ArrowUp':
        next = snapToStep(v + (e.shiftKey ? big : step), min, max, step);
        break;
      case 'ArrowLeft':
      case 'ArrowDown':
        next = snapToStep(v - (e.shiftKey ? big : step), min, max, step);
        break;
      case 'PageUp':
        next = snapToStep(v + big, min, max, step);
        break;
      case 'PageDown':
        next = snapToStep(v - big, min, max, step);
        break;
      case 'Home':
        next = min;
        break;
      case 'End':
        next = max;
        break;
      default:
        return;
    }
    e.preventDefault();
    if (next !== v) {
      paint(next);
      commit(next);
    }
  };

  const tickLefts = useMemo(() => {
    if (variant !== 'precision' || !ticks || ticks < 2) return [];
    return Array.from({ length: ticks }, (_, i) => i / (ticks - 1));
  }, [ticks, variant]);

  const reduced = isMotionDisabled();
  const t = max === min ? 0 : (value - min) / (max - min);
  const valueText = formatValue ? formatValue(value) : String(value);

  return (
    <div
      ref={rootRef}
      role="slider"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={valueText}
      aria-disabled={disabled || undefined}
      data-testid={testId}
      data-variant={variant}
      className={`nxsl nxsl--${variant} nxsl--${size} ${dragging ? 'nxsl--dragging' : ''} ${
        disabled ? 'nxsl--disabled' : ''
      } ${reduced ? 'nxsl--reduced' : ''} ${className}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={onKeyDown}
    >
      <div ref={trackRef} className="nxsl-track">
        {variant === 'waveform' ? (
          <div className="nxsl-bars" aria-hidden="true">
            {WAVEFORM_HEIGHTS.map((h, i) => (
              <span
                key={i}
                ref={(el) => {
                  if (el) barRefs.current[i] = el;
                }}
                className="nxsl-bar"
                style={{ height: `${h}%` }}
              />
            ))}
          </div>
        ) : (
          <>
            <div className="nxsl-rail" aria-hidden="true" />
            {variant === 'cinematic' && (
              <div ref={bufferedRef} className="nxsl-buffered" aria-hidden="true" />
            )}
            {tickLefts.length > 0 && (
              <div className="nxsl-ticks" aria-hidden="true">
                {tickLefts.map((tt, i) => (
                  <span
                    key={i}
                    className={`nxsl-tick ${tt <= t ? 'nxsl-tick--passed' : ''}`}
                    style={{ left: `calc(${(tt * 100).toFixed(3)}% )` }}
                  />
                ))}
              </div>
            )}
            {variant === 'mechanical' && centerMark && (
              <span className="nxsl-mark" aria-hidden="true" />
            )}
            <div ref={fillRef} className="nxsl-fill" aria-hidden="true">
              {variant === 'energy' && <span className="nxsl-shimmer" aria-hidden="true" />}
            </div>
            <div ref={thumbRef} className="nxsl-thumb" aria-hidden="true">
              <span className="nxsl-thumb-core" />
              {/* In the hand it is a drop of glass, and the rail bends under it. */}
              {dragging && <span className="nxsl-drop" ref={drop} />}
            </div>
          </>
        )}
      </div>
    </div>
  );
};
