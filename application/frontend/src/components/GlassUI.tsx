/** The shared pieces: GlassButton, GlassModal, ConfirmDialog, SegmentedGlassBar, page transitions and the error guard. */
import { Busy } from './sea';
import React, { useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { SPRING } from '../utils/motion';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, PresenceContext } from 'framer-motion';
import { AlertTriangle, Check, ChevronDown, Copy, RefreshCw, X } from 'lucide-react';
import NEXUS_MARK from '../assets/nexus-mark.png';
import { formatBytes as clientFormatBytes } from '../api/client';
import { isMotionDisabled, NX_SNAP, NX_SPRING } from '../utils/motion';
import { heroGlass, lastPress } from '../utils/pointerLight';
import { isMissing, readAgain } from '../utils/missing';
import { takeZoom } from '../utils/zoom';
import { capsule, look } from '../utils/liquid';
import { ARRIVALS, easeOf } from '../utils/arrivals';
import { LiveChart } from './LiveChart';

export { clientFormatBytes as formatBytes };

export const APPLE_SPRING_SNAPPY = {
  type: 'spring' as const,
  ...SPRING.quick,
};

export const APPLE_SPRING_SIDEBAR = {
  type: 'spring' as const,
  ...SPRING.move,
};

export { isMotionDisabled };

const CASCADE_EASE = 'cubic-bezier(0.22, 1, 0.36, 1)';

/**
 * Collects top-to-bottom / left-to-right visual blocks inside a tool or sub-tab
 * (unwrapping `display: contents` anchors and skipping fixed modal portals) and
 * plays a GPU-composited stagger cascade with `fill: 'backwards'` so zero
 * inline transform or stacking context remains once settled.
 */
function runStaggerCascade(
  container: HTMLElement | null,
  mode: 'tool' | 'subtab' = 'tool',
  subtle = false
): () => void {
  if (!container || isMotionDisabled() || typeof Element === 'undefined') {
    return () => {};
  }

  const unwrapChildren = (parent: HTMLElement): HTMLElement[] => {
    const result: HTMLElement[] = [];
    for (const node of Array.from(parent.children)) {
      if (!(node instanceof HTMLElement)) continue;
      const cs = window.getComputedStyle(node);
      if (cs.display === 'none' || cs.position === 'fixed') continue;
      if (node.getAttribute('role') === 'dialog') continue;
      if (cs.display === 'contents') {
        result.push(...unwrapChildren(node));
      } else {
        result.push(node);
      }
    }
    return result;
  };

  let root = container;
  const direct = unwrapChildren(container);
  if (direct.length === 1) {
    const inner = unwrapChildren(direct[0]);
    if (inner.length >= 1) {
      root = direct[0];
    }
  }

  const rows = unwrapChildren(root);
  const targets: { el: HTMLElement; delay: number; isEmblem?: boolean; isCard?: boolean }[] = [];
  const seen = new Set<HTMLElement>();
  const baseStep = mode === 'tool' ? 42 : 34;
  const cardStep = mode === 'tool' ? 32 : 26;
  let cursorMs = 0;

  for (let rIdx = 0; rIdx < rows.length && rIdx < 12; rIdx++) {
    const row = rows[rIdx];
    const cs = window.getComputedStyle(row);

    // Header emblem pop on first row
    if (rIdx === 0) {
      const emblem = row.querySelector<HTMLElement>(
        '.nexus-module-header-badge, [data-header-emblem="true"]'
      );
      if (emblem && !seen.has(emblem)) {
        seen.add(emblem);
        targets.push({ el: emblem, delay: 0, isEmblem: true });
      }
    }

    // If the row itself is a multi-column CSS grid, cascade each grid cell left-to-right
    if (cs.display === 'grid') {
      const cells = unwrapChildren(row);
      if (cells.length >= 2) {
        cells.slice(0, 12).forEach((cell, cIdx) => {
          if (!seen.has(cell)) {
            seen.add(cell);
            targets.push({
              el: cell,
              delay: Math.min(340, cursorMs + cIdx * cardStep),
              isCard: true,
            });
          }
        });
        cursorMs = Math.min(320, cursorMs + baseStep + Math.min(cells.length, 4) * 18);
        continue;
      }
    }

    if (!seen.has(row)) {
      seen.add(row);
      targets.push({ el: row, delay: Math.min(320, cursorMs) });
    }

    // Also cascade direct cards inside inner grids (e.g. Quick Launch, KPI tiles, Theme cards)
    const innerGrids = Array.from(row.querySelectorAll<HTMLElement>('.grid')).filter(
      (g) => g.children.length >= 2 && g.children.length <= 12
    );
    if (innerGrids.length > 0) {
      let innerIdx = 0;
      for (const g of innerGrids.slice(0, 2)) {
        for (const card of unwrapChildren(g).slice(0, 8)) {
          if (!seen.has(card)) {
            seen.add(card);
            targets.push({
              el: card,
              delay: Math.min(360, cursorMs + 28 + innerIdx * 26),
              isCard: true,
            });
            innerIdx++;
          }
        }
      }
    }

    cursorMs = Math.min(320, cursorMs + baseStep);
  }

  const anims: Animation[] = [];
  const yDist = subtle ? 6 : mode === 'tool' ? 14 : 10;
  const dur = subtle ? 220 : mode === 'tool' ? 370 : 310;

  for (const t of targets) {
    if (typeof t.el.animate !== 'function') continue;
    try {
      const keyframes: Keyframe[] = t.isEmblem
        ? [
            {
              opacity: 0.02,
              transform: 'translate3d(0, 8px, 0) scale(0.80) rotate(-6deg)',
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scale(1.03) rotate(0deg)',
              offset: 0.52,
            },
            {
              opacity: 1,
              transform: 'translate3d(0, 0, 0) scale(1) rotate(0deg)',
            },
          ]
        : t.isCard
          ? [
              {
                opacity: 0.02,
                transform: `translate3d(0, ${yDist}px, 0) scale(0.984)`,
              },
              {
                opacity: 0.88,
                transform: 'translate3d(0, 0, 0) scale(1)',
                offset: 0.5,
              },
              {
                opacity: 1,
                transform: 'translate3d(0, 0, 0) scale(1)',
              },
            ]
          : [
              {
                opacity: 0.02,
                transform: `translate3d(0, ${yDist}px, 0)`,
              },
              {
                opacity: 0.88,
                transform: 'translate3d(0, 0, 0)',
                offset: 0.5,
              },
              {
                opacity: 1,
                transform: 'translate3d(0, 0, 0)',
              },
            ];

      const anim = t.el.animate(keyframes, {
        duration: t.isEmblem ? dur + 40 : dur,
        delay: t.delay,
        easing: CASCADE_EASE,
        fill: 'backwards',
      });
      anims.push(anim);
    } catch {
      // Ignore unsupported environments
    }
  }

  return () => {
    for (const a of anims) {
      try {
        a.cancel();
      } catch {
        // ignore
      }
    }
  };
}

/**
 * One page leaves, the next one comes from the side where it stands in the
 * sidebar. The page moves as a whole: its parts do not fly in one by one.
 */
export const ToolCascadeStage: React.FC<{
  moduleKey: string;
  isExitingLeadIn?: boolean;
  subtle?: boolean;
  way?: 1 | -1;
  children: React.ReactNode;
}> = ({ moduleKey, isExitingLeadIn = false, subtle = false, way = 1, children }) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reduced = isMotionDisabled();
  const wayRef = useRef(way);
  wayRef.current = way;

  useLayoutEffect(() => {
    const el = stageRef.current;
    if (reduced || !el || typeof el.animate !== 'function') return undefined;
    // Every tool arrives in its own way (utils/arrivals.ts); in a calmer look it only rises from where it sits in the sidebar.
    const own = subtle ? undefined : ARRIVALS[moduleKey as keyof typeof ARRIVALS];
    const far = (subtle ? 10 : 30) * wayRef.current;
    if (own?.o) el.style.transformOrigin = own.o;
    /* Some arrivals carry the whole page past the window's padding (cleaner
       54px and a skew, transfers 76px and a turn): sampled mid-arrival the
       page is wider than the window, and a slow computer is sampled exactly
       then. The box immediately around the page clips sideways for the
       arrival only — the movement is unchanged, and once it lands the clip
       goes, so shadows, menus and windows are never cut at rest. */
    const box = el.parentElement;
    const boxOverflow = box?.style.overflowX ?? '';
    if (box) box.style.overflowX = 'clip';
    const unclip = () => { if (box) box.style.overflowX = boxOverflow; };
    // Lists that can be put in another order come in only now (styles/moves.css).
    /* The gate is not a clock: on a slow computer the cards can be there at
       once and their movement still not have begun seconds later, and taking
       data-arriving away at a fixed 2400 ms cancelled that movement before it
       ever started (count cards: there 283 ms after the gate opened, gate shut
       before the first picture that would have started them, so they simply
       appeared). The gate stays until the list movement has really ended --
       each row that has come in is marked, so putting it in another order
       later does not bring it in again -- and a list whose content is still
       on its way keeps the gate until it comes in. 20 s is only the safety
       net for a movement that never comes. */
    el.dataset.arriving = '';
    const LIST_MOVES = new Set(['t-count-card', 't-download-row', 't-transfer-row']);
    let entered = false, minDone = false, cap = 0;
    const pending = () => el.getAnimations({ subtree: true }).some((a) => LIST_MOVES.has((a as Animation & { animationName?: string }).animationName ?? '') && a.playState !== 'finished' && a.playState !== 'idle');
    const closeGate = () => { window.clearTimeout(cap); el.removeEventListener('animationend', onEnd); delete el.dataset.arriving; };
    const checkGate = () => { if (minDone && entered && !pending()) closeGate(); };
    const onEnd = (e: AnimationEvent) => { if (!LIST_MOVES.has(e.animationName)) return; (e.target as HTMLElement).dataset.entered = ''; entered = true; checkGate(); };
    el.addEventListener('animationend', onEnd);
    const settled = window.setTimeout(() => { minDone = true; checkGate(); if (el.dataset.arriving !== undefined) cap = window.setTimeout(closeGate, 17600); }, 2400);
    const duration = own?.ms ?? (subtle ? 300 : 560);
    const slide = el.animate(
      own ? [{ transform: own.from }, ...(own.via ? [{ transform: own.via, offset: 0.6 }] : []), { transform: 'none' }] : [{ transform: `translate3d(0, ${far}px, 0) scale(${subtle ? 1 : 0.988})` }, { transform: 'translate3d(0, 0, 0) scale(1)' }],
      { duration, easing: own ? (own.via ? 'cubic-bezier(0.22, 1, 0.36, 1)' : easeOf(own)) : subtle ? NX_SNAP : NX_SPRING, id: own?.id }
    );
    /* Safety net: a cancelled animation never fires onfinish, and on a very
       slow computer the timeline can sit at the first frame for seconds.
       At duration + 300ms the slide is cancelled first — the page is back
       where it rests, nothing outside the window — and only then the clip
       goes. Unclipping alone would expose the still-arriving page. */
    const safety = window.setTimeout(() => { slide.cancel(); el.style.transformOrigin = ''; unclip(); }, duration + 300);
    // Glass inside something that fades sees nothing of what lies behind it. Over a background of yours each card fades
    // by itself, and bends it from the first picture on.
    look();
    const lenses = [...el.querySelectorAll<HTMLElement>('[data-lens]')], soft = { duration: subtle ? 160 : 240, easing: 'ease-out' };
    const fades = (lenses.length ? lenses : [el]).map((x) => { const a = x.animate([{ opacity: 0 }, { opacity: 1 }], soft); a.onfinish = () => a.cancel(); return a; });
    // Finished is not gone: left here, they would keep the page's way out off the graphics card.
    slide.onfinish = () => { window.clearTimeout(safety); slide.cancel(); el.style.transformOrigin = ''; unclip(); };
    slide.oncancel = () => { window.clearTimeout(safety); el.style.transformOrigin = ''; unclip(); };
    return () => {
      window.clearTimeout(settled);
      window.clearTimeout(cap);
      el.removeEventListener('animationend', onEnd);
      window.clearTimeout(safety);
      unclip();
      slide.cancel();
      fades.forEach((a) => a.cancel());
    };
  }, [moduleKey, reduced, subtle]);

  return (
    <div
      ref={stageRef}
      key={moduleKey}
      className="nx-page"
      data-leaving={!reduced && isExitingLeadIn ? (way > 0 ? 'up' : 'down') : undefined}
    >
      {children}
    </div>
  );
};

/**
 * Official NEXUS Liquid Glass Squircle Brand Icon
 */
export const NexusLogoMark: React.FC<{
  size?: number;
  processing?: boolean;
  interactive?: boolean;
  className?: string;
}> = ({ size = 38, processing = false, interactive = true, className = '' }) => (
  <motion.div
    data-testid="nexus-brand-icon"
    initial={isMotionDisabled() ? false : { opacity: 0, scale: 0.94 }}
    animate={{ opacity: 1, scale: 1 }}
    whileHover={interactive && !isMotionDisabled() ? { scale: 1.05, y: -1 } : undefined}
    whileTap={interactive && !isMotionDisabled() ? { scale: 0.96 } : undefined}
    transition={isMotionDisabled() ? { duration: 0 } : { type: 'spring', ...SPRING.quick }}
    style={{ width: size, height: size }}
    className={`relative shrink-0 select-none inline-flex items-center justify-center leading-none align-middle ${className}`}
  >
    {processing && (
      <span className="absolute -inset-1 rounded-[26%] bg-sky-500/35 blur-md animate-pulse pointer-events-none" />
    )}
    <img
      src={NEXUS_MARK}
      alt=""
      width={size}
      height={size}
      draggable={false}
      style={{
        width: size,
        height: size,
        objectFit: 'contain',
        filter: 'var(--brand-mark-shadow)',
      }}
      className="relative z-10 block select-none pointer-events-none"
    />
  </motion.div>
);

export const GlassCard: React.FC<
  React.HTMLAttributes<HTMLDivElement> & {
    children: React.ReactNode;
    className?: string;
    style?: React.CSSProperties;
    interactive?: boolean;
    surface?: 'solid' | 'glass';
    padding?: string;
    onClick?: () => void;
    testId?: string;
    title?: string;
  }
> = ({
  children,
  className = '',
  style,
  interactive = false,
  surface = 'solid',
  padding = 'p-5',
  onClick,
  testId,
  title,
  ...rest
}) => {
  const surfaceClass =
    surface === 'glass'
      ? `liquid-glass ${
          interactive
            ? 'liquid-glass-interactive cursor-pointer hover:-translate-y-0.5 active:translate-y-0'
            : ''
        }`
      : `nexus-card-standard ${
          interactive
            ? 'nexus-card-standard-interactive cursor-pointer hover:-translate-y-0.5 active:translate-y-0'
            : ''
        }`;

  return (
    <div
      data-testid={testId}
      data-surface={surface}
      data-material-role={surface === 'glass' ? 'elevated' : 'standard'}
      title={title}
      onClick={onClick}
      style={style}
      className={`${surfaceClass} rounded-2xl ${padding} ${className}`}
      {...rest}
    >
      {children}
    </div>
  );
};

/**
 * Solid high-contrast telemetry card (never blurred) for crisp live numbers & charts
 */
export const TelemetryCard: React.FC<
  React.HTMLAttributes<HTMLDivElement> & {
    testId?: string;
    interactive?: boolean;
    padding?: string;
  }
> = ({
  children,
  className = '',
  testId,
  interactive = false,
  padding = 'p-4',
  ...rest
}) => (
  <div
    data-testid={testId}
    data-surface="solid-telemetry"
    data-material-role="solid-fallback"
    className={`solid-telemetry-card rounded-2xl ${padding} ${
      interactive
        ? 'solid-surface-interactive cursor-pointer hover:-translate-y-0.5 active:translate-y-0'
        : ''
    } ${className}`}
    {...rest}
  >
    {children}
  </div>
);

/**
 * Apple-inspired Segmented Liquid Glass Control Bar with smooth sliding indicator pill
 */
// Hard cap on elastic overshoot past the strip edges (px). Keeps the pill
// visually anchored near the strip no matter how far the pointer travels.
const SEG_MAX_ELASTIC_OVERSHOOT_PX = 24;

/** Parse a #RGB / #RRGGBB hex accent into linear RGB bytes (fusion engine). */
const parseHexColor = (c: string): [number, number, number] | null => {
  const m = /^#?([0-9a-fA-F]{6}|[0-9a-fA-F]{3})$/.exec(c.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length === 3) h = h.split('').map((ch) => ch + ch).join('');
  const n = parseInt(h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/** How far the glass stands out around the pill while it moves. */
const DROP_RIM = 3;

export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
  testId?: string;
  /** Disabled options are skipped by pointer hit-testing, drag preview,
   * wheel/keyboard stepping and rendered inert with reduced contrast. */
  disabled?: boolean;
  /** Native tooltip — required context for icon-only options. */
  title?: string;
  /** Optional contextual accent (NEXUS palette color). The active pill
   * cross-fades to a theme-coherent mix of this color when selected. */
  accent?: string;
}

export function SegmentedGlassBar<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'md',
  className = '',
  fullWidth = false,
  fusion = false,
  trailing = null,
  ariaLabel,
  style,
}: {
  options: SegmentedOption<T>[];
  value: T | null;
  onChange: (next: T) => void;
  layoutId?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  fullWidth?: boolean;
  /** Dynamic color fusion: while the pill slides, its tint continuously blends
   * between the accents of the options bracketing the pill (needs ≥2 accents). */
  fusion?: boolean;
  /** Optional non-select element (e.g. a disclosure button) rendered after the options. */
  trailing?: React.ReactNode;
  ariaLabel?: string;
  style?: React.CSSProperties;
}) {
  const autoId = useId();
  const groupLayoutId = layoutId || `seg-pill-${autoId}`;
  const reduced = isMotionDisabled();
  const [hoveredId, setHoveredId] = useState<T | null>(null);
  const [pendingVal, setPendingVal] = useState<T | null>(value);
  const pendingRef = useRef(pendingVal);
  pendingRef.current = pendingVal;
  const switchTimerRef = useRef<number | null>(null);
  /** A choice made and not yet told to the page. */
  const owed = useRef<(() => void) | null>(null);

  // ---- v2 drag-to-switch spring system (refs only — zero re-render per frame) ----
  const containerRef = useRef<HTMLDivElement | null>(null);
  const btnRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const pillRef = useRef<HTMLSpanElement | null>(null);
  const dropRef = useRef<HTMLSpanElement | null>(null);
  const glassRef = useRef<ReturnType<typeof capsule> | null>(null);
  const strayRef = useRef<(() => void) | null>(null);
  const refusedRef = useRef(0);
  const optionsRef = useRef(options);
  const valueRef = useRef<T | null>(value);
  const onChangeRef = useRef(onChange);
  const springRef = useRef({
    left: 0,
    width: 0,
    vLeft: 0,
    vWidth: 0,
    tLeft: 0,
    tWidth: 0,
    top: 0,
    height: 0,
    vTop: 0,
    vHeight: 0,
    tTop: 0,
    tHeight: 0,
    baseLeft: 0,
    baseWidth: 0,
    running: false,
    raf: 0,
    lastT: 0,
    dragging: false,
    dragStartX: 0,
    dragX: 0,
    dragPointerRel: null as number | null,
    dragMoved: false,
    /** Where along the pill the finger holds it, 0 to 1. */
    grip: 0.5,
    suppressClick: false,
    pendingTarget: null as T | null,
    placed: false,
  });

  optionsRef.current = options;
  valueRef.current = value;
  onChangeRef.current = onChange;

  // Fusion engine inputs: parsed accents of the options (only when ≥2 exist).
  const fusionColors = useMemo(() => {
    if (!fusion) return null;
    const map = new Map<T, [number, number, number]>();
    for (const o of options) {
      const c = o.accent ? parseHexColor(o.accent) : null;
      if (c) map.set(o.id, c);
    }
    return map.size >= 2 ? map : null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fusion, options]);
  const fusionColorsRef = useRef(fusionColors);
  fusionColorsRef.current = fusionColors;

  // Where every option is, kept until the strip or an option changes size. Asked again at each click and each
  // frame, it made the browser lay out the window in the middle of the movement.
  const places = useRef(new Map<T, { left: number; width: number; top: number; height: number }>());
  const geomFor = (
    id: T,
  ): { left: number; width: number; top: number; height: number } | null => {
    const known = places.current.get(id);
    if (known) return known;
    const el = btnRefs.current.get(id);
    const c = containerRef.current;
    if (!el || !c) return null;
    // Layout units (offset*) — immune to whileTap transforms and wraps.
    const g = {
      left: el.offsetLeft,
      width: el.offsetWidth,
      top: el.offsetTop,
      height: el.offsetHeight,
    };
    if (g.width) places.current.set(id, g);
    return g;
  };

  /** How far the options go. In a narrow window the strip rolls: it is longer than what is seen of it. */
  const reach = (c: HTMLElement): number =>
    Math.max(c.offsetWidth, ...[...btnRefs.current.keys()].map((id) => geomFor(id)).map((g) => (g ? g.left + g.width + 4 : 0)));

  const applyPill = (s: typeof springRef.current) => {
    const pill = pillRef.current;
    if (!pill) return;
    // On the way it is a little longer, on both sides alike. At rest it is exactly where the chosen word is.
    const more = s.running ? s.width * Math.min(0.09, Math.abs(s.vLeft) * 0.00012) : 0;
    const w = Math.max(8, s.width + more), x = s.left - more / 2;
    pill.style.transform = `translate3d(${x}px, 0, 0)`;
    pill.style.width = `${w}px`;
    pill.style.top = `${s.top}px`;
    pill.style.height = `${s.height}px`;
    // The drop is the same piece: the pill with a rim of glass around it, never of a size of its own.
    const drop = dropRef.current;
    if (!drop) return;
    const dw = Math.round(w + DROP_RIM * 2), dh = Math.round(s.height + DROP_RIM * 2);
    drop.style.width = `${dw}px`;
    drop.style.height = `${dh}px`;
    drop.style.transform = `translate3d(${x + w / 2 - dw / 2}px, ${s.top + s.height / 2 - dh / 2}px, 0)`;
    glassRef.current?.size(dw, dh);
  };

  // ---- r22 dynamic color fusion ----
  // While the pill is in motion, its tint continuously blends between the
  // accents of the same-row options bracketing the pill center (wrap-aware:
  // options on other rows never participate). The specular sheen follows the
  // pointer while dragging, or leans into the direction of motion.
  const applyFusedAccent = (s: typeof springRef.current) => {
    const pill = pillRef.current;
    const map = fusionColorsRef.current;
    if (!pill || !map) return;
    const opts = optionsRef.current;
    const cx = s.left + s.width / 2;
    const cy = s.top + s.height / 2;
    let leftId: T | null = null;
    let rightId: T | null = null;
    let leftCx = -Infinity;
    let rightCx = Infinity;
    for (const o of opts) {
      const g = geomFor(o.id);
      if (!g) continue;
      if (Math.abs(g.top + g.height / 2 - cy) > g.height * 0.75) continue;
      const ocx = g.left + g.width / 2;
      if (ocx <= cx && ocx > leftCx) { leftCx = ocx; leftId = o.id; }
      if (ocx > cx && ocx < rightCx) { rightCx = ocx; rightId = o.id; }
    }
    const a = leftId !== null ? map.get(leftId) : null;
    const b = rightId !== null ? map.get(rightId) : null;
    let mixed: [number, number, number] | null = null;
    if (a && b) {
      const span = Math.max(1, rightCx - leftCx);
      const t = Math.min(1, Math.max(0, (cx - leftCx) / span));
      mixed = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
        a[2] + (b[2] - a[2]) * t,
      ];
    } else if (a || b) {
      mixed = (a ?? b) as [number, number, number];
    }
    if (!mixed) return;
    pill.classList.add('seg-fusion-live');
    const rgb = `${Math.round(mixed[0])}, ${Math.round(mixed[1])}, ${Math.round(mixed[2])}`;
    const overlay = pill.firstElementChild as HTMLElement | null;
    if (overlay) overlay.style.backgroundColor = `rgba(${rgb}, 0.3)`;
    pill.style.boxShadow = `0 0 0 1px rgba(${rgb}, 0.38), 0 8px 26px -10px rgba(${rgb}, 0.5)`;
    let sheenPct = 50;
    if (s.dragging && s.dragPointerRel !== null) {
      sheenPct = ((s.dragPointerRel - s.left) / Math.max(1, s.width)) * 100;
    } else if (s.vLeft > 60) sheenPct = 18;
    else if (s.vLeft < -60) sheenPct = 82;
    sheenPct = Math.min(92, Math.max(8, sheenPct));
    pill.style.setProperty('--seg-sheen-x', `${sheenPct}%`);
  };

  // On settle: remove the live-fusion class and write the exact final accent.
  const syncSettledAccent = () => {
    const pill = pillRef.current;
    if (!pill || !fusionColorsRef.current) return;
    pill.classList.remove('seg-fusion-live');
    pill.style.setProperty('--seg-sheen-x', '50%');
    const active = optionsRef.current.find((o) => o.id === valueRef.current);
    const c = active?.accent ? parseHexColor(active.accent) : null;
    const overlay = pill.firstElementChild as HTMLElement | null;
    if (!c) {
      if (overlay) overlay.style.backgroundColor = 'transparent';
      pill.style.boxShadow = '';
      return;
    }
    const rgb = `${c[0]}, ${c[1]}, ${c[2]}`;
    if (overlay) overlay.style.backgroundColor = `rgba(${rgb}, 0.3)`;
    pill.style.boxShadow = `0 0 0 1px rgba(${rgb}, 0.38)`;
  };

  // ---- r22 wrap-aware 2D hit testing ----
  // Rows share X ranges when the strip wraps, so the option under the pointer
  // is resolved from each button's full rect (x AND y); fallback = nearest 2D.
  const hitOptionFor = (clientX: number, clientY: number): T | null => {
    const opts = optionsRef.current;
    let best: T | null = null;
    let bestD = Infinity;
    for (const o of opts) {
      if (o.disabled) continue;
      const el = btnRefs.current.get(o.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (
        clientX >= r.left - 2 &&
        clientX <= r.right + 2 &&
        clientY >= r.top - 2 &&
        clientY <= r.bottom + 2
      ) {
        return o.id;
      }
      const dx = Math.max(r.left - clientX, clientX - r.right, 0);
      const dy = Math.max(r.top - clientY, clientY - r.bottom, 0);
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = o.id;
      }
    }
    return best;
  };

  /** Something is chosen: the piece is there, and the drop of glass around it, too, moving or not.
   *  Nothing chosen: both go — the drop alone, sized from an unplaced pill,
   *  sat at the strip's corner as a grey dash. */
  const seen = (yes: boolean) => {
    if (pillRef.current) pillRef.current.style.opacity = yes ? '1' : '0';
    if (dropRef.current) dropRef.current.style.opacity = yes ? '1' : '0';
    containerRef.current?.toggleAttribute('data-chosen', yes);
  };

  const stopLoop = (s: typeof springRef.current) => {
    s.running = false;
    containerRef.current?.removeAttribute('data-moving');
    if (s.raf) {
      window.cancelAnimationFrame(s.raf);
      s.raf = 0;
    }
  };

  const startLoop = (s: typeof springRef.current) => {
    if (reduced) return;
    // Also when it is moving already: a little way may have become a long one.
    if (s.dragging || Math.abs(s.tLeft - s.left) + Math.abs(s.tTop - s.top) > 6) containerRef.current?.setAttribute('data-moving', '');
    if (s.running) return;
    s.running = true;
    s.lastT = 0;
    applyPill(s); // the glass has its size before it is seen
    s.raf = window.requestAnimationFrame(stepLoop);
  };

  // Rubber-band: resisting offset past the strip boundaries (px → damped),
  // hard-capped so far drags cannot fling the pill beyond a calculated,
  // bounded distance (user-facing limit, not unbounded physics).
  const rubberBand = (over: number, dimension: number): number =>
    Math.min(
      SEG_MAX_ELASTIC_OVERSHOOT_PX,
      (dimension * over) / (dimension + 0.55 * over),
    );

  const stepLoop = (now: number) => {
    const s = springRef.current;
    if (!s.running) return;
    if (!s.lastT) s.lastT = now;
    const passed = Math.min(0.064, Math.max(0.001, (now - s.lastT) / 1000));
    s.lastT = now;

    // While dragging, the target follows the pointer with edge resistance.
    if (s.dragging) {
      const c = containerRef.current;
      const cw = c ? reach(c) : s.tLeft + s.tWidth;
      // As wide as the word under the finger, and held where it was taken.
      const over = pendingPreviewRef.current === null ? null : geomFor(pendingPreviewRef.current);
      const wide = over?.width ?? s.baseWidth;
      let desired = (s.dragPointerRel ?? s.baseLeft + s.dragX) - wide * s.grip;
      const minLeft = 0;
      const maxLeft = Math.max(0, cw - wide);
      if (desired < minLeft) desired = minLeft - rubberBand(minLeft - desired, cw);
      if (desired > maxLeft) desired = maxLeft + rubberBand(desired - maxLeft, cw);
      s.tLeft = desired;
      s.tWidth = wide;
      // Horizontal drag: vertical target stays pinned to the active row.
      s.tTop = s.top;
      s.tHeight = s.height;
    }

    // Damped harmonic oscillator — frame-rate independent, settles cleanly.
    // While dragging, a stiffer setup keeps the pill close to the pointer.
    const STIFFNESS = s.dragging ? 900 : 380;
    const DAMPING = s.dragging ? 56 : 33;
// In steps of four thousandths, however long the picture took: in one long step the spring threw the pill off its bar.
    for (let left = passed; left > 0; left -= 0.004) {
      const dt = Math.min(0.004, left);
      s.vLeft += ((s.tLeft - s.left) * STIFFNESS - s.vLeft * DAMPING) * dt;
      s.left += s.vLeft * dt;
      s.vWidth += ((s.tWidth - s.width) * STIFFNESS - s.vWidth * DAMPING) * dt;
      s.width += s.vWidth * dt;
      s.vTop += ((s.tTop - s.top) * STIFFNESS - s.vTop * DAMPING) * dt;
      s.top += s.vTop * dt;
      s.vHeight += ((s.tHeight - s.height) * STIFFNESS - s.vHeight * DAMPING) * dt;
      s.height += s.vHeight * dt;
    }

    applyPill(s);
    applyFusedAccent(s);

    const settled =
      !s.dragging &&
      Math.abs(s.tLeft - s.left) < 0.4 &&
      Math.abs(s.tWidth - s.width) < 0.4 &&
      Math.abs(s.tTop - s.top) < 0.4 &&
      Math.abs(s.tHeight - s.height) < 0.4 &&
      Math.abs(s.vLeft) < 4 &&
      Math.abs(s.vWidth) < 4 &&
      Math.abs(s.vTop) < 4 &&
      Math.abs(s.vHeight) < 4;
    if (settled) {
      // At rest the pill must sit exactly inside the strip: clamp any residual
      // elastic offset back to true geometry before stopping the loop.
      const c2 = containerRef.current;
      if (c2 && !s.dragging) {
        s.tLeft = Math.max(0, Math.min(s.tLeft, Math.max(0, reach(c2) - s.tWidth)));
      }
      s.left = s.tLeft;
      s.width = s.tWidth;
      s.top = s.tTop;
      s.height = s.tHeight;
      s.vLeft = 0;
      s.vWidth = 0;
      s.vTop = 0;
      s.vHeight = 0;
      stopLoop(s);
      applyPill(s);
      syncSettledAccent();
      return;
    }
    s.raf = window.requestAnimationFrame(stepLoop);
  };

  const snapTo = (id: T, opts?: { instant?: boolean }) => {
    const s = springRef.current;
    const g = geomFor(id);
    if (!g) return;
    s.tLeft = g.left;
    s.tWidth = g.width;
    s.tTop = g.top;
    s.tHeight = g.height;
    if (opts?.instant || reduced || !s.placed) {
      s.left = g.left;
      s.width = g.width;
      s.top = g.top;
      s.height = g.height;
      s.vLeft = 0;
      s.vWidth = 0;
      s.vTop = 0;
      s.vHeight = 0;
      s.placed = true;
      stopLoop(s);
      applyPill(s);
      syncSettledAccent();
      return;
    }
    startLoop(s);
  };

  const ids = options.map((o) => o.id).join('|');
  useLayoutEffect(() => {
    const s = springRef.current;
    // The first answer comes in this same picture, right after the browser has laid the page out: nothing is measured before.
    const ro = new ResizeObserver(() => {
      places.current.clear();
      // The page behind it changes with the choice, and the strip a little with it: a movement on its way goes on, to where the word is now.
      if (valueRef.current !== null && !s.dragging) snapTo(s.running ? pendingRef.current ?? valueRef.current : valueRef.current, { instant: !s.running });
      seen(valueRef.current !== null && (geomFor(valueRef.current)?.width ?? 0) > 0);
    });
    if (containerRef.current) ro.observe(containerRef.current);
    btnRefs.current.forEach((el) => el && ro.observe(el));
    return () => {
      ro.disconnect();
      stopLoop(s);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ids]);

  // Controlled value changes → spring to the new option (queued if mid-drag).
  useEffect(() => {
    const s = springRef.current;
    setPendingVal(value);
    // First place after nothing chosen: the observer above only speaks when a
    // size changes, and choosing a site resizes nothing — waiting for it left
    // the unplaced pill (8x0, opacity 1) at the strip's corner as a grey dash,
    // with no pill on the chosen word. Place it here, where the word already
    // has its size; if it has none yet (hidden), the observer still will.
    if (!s.placed && value !== null && (geomFor(value)?.width ?? 0) > 0) snapTo(value, { instant: true });
    seen(value !== null && (geomFor(value)?.width ?? 0) > 0);
    if (s.dragging) {
      s.pendingTarget = value;
      return;
    }
    if (value === null) {
      s.placed = false; // the next one appears where it is, and does not fly in from the edge
      return;
    }
    snapTo(value);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  useEffect(() => {
    return () => {
      // A page closed right after a choice: the choice counts all the same.
      owed.current?.();
      strayRef.current?.();
      window.clearTimeout(refusedRef.current);
    };
  }, []);

  // A choice made with the hand must not leave the keyboard ring standing on
  // the word that was chosen before (the orange outline around Video while
  // Audio was chosen): while the hand is on the strip the ring is held back,
  // and letting go blurs the tab, as a plain click already did. The keyboard
  // clears the mark and keeps its ring.
  const pointerFocus = (on: boolean) => {
    const c = containerRef.current;
    if (!c) return;
    if (on) c.dataset.pointerFocus = 'true';
    else delete c.dataset.pointerFocus;
  };
  const blurTab = () => {
    const a = document.activeElement;
    if (a instanceof HTMLElement && a.getAttribute('role') === 'tab' && containerRef.current?.contains(a)) a.blur();
  };

  const commitSelect = (nextId: T, isPointerClick: boolean, el?: HTMLButtonElement) => {
    if (isPointerClick) el?.blur();
    // r22: no early-return for the already-selected option — modules may rely
    // on re-click semantics (e.g. media platform chips deselect when tapped
    // again with an empty URL). The short wait still dedupes the
    // endDrag + click double-fire into a single onChange.
    setPendingVal(nextId);
    if (reduced) {
      onChangeRef.current(nextId);
      return;
    }
    // The pill glides first, then the page is told.
    snapTo(nextId);
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
    }
    // The choice counts from the next painted frame, when the pill has moved. Whatever is pressed before that
    // comes after it: on a slow computer this choice arrived second and undid the one made next.
    let mine = 0;
    const commit = () => {
      for (const k of ['keydown', 'pointerdown', 'click']) window.removeEventListener(k, next, true);
      if (switchTimerRef.current !== mine) return; // a newer choice took its place
      window.clearTimeout(switchTimerRef.current);
      switchTimerRef.current = null;
      owed.current = null;
      onChangeRef.current(nextId);
      // The page may say no, or could not save it: then the pill goes back to what counts.
      window.clearTimeout(refusedRef.current);
      refusedRef.current = window.setTimeout(() => {
        const s = springRef.current;
        if (s.dragging || valueRef.current === null || valueRef.current === pendingRef.current) return;
        setPendingVal(valueRef.current);
        snapTo(valueRef.current);
      }, 1500);
    };
    // The click that ends a drag on this same strip is not a new action.
    const next = (e: Event) => { if (e.type === 'keydown' || !containerRef.current?.contains(e.target as Node)) commit(); };
    mine = switchTimerRef.current = window.setTimeout(commit, 48);
    owed.current = commit;
    requestAnimationFrame(() => requestAnimationFrame(commit)); // the timer is for a hidden window
    for (const k of ['keydown', 'pointerdown', 'click']) window.addEventListener(k, next, true);
  };

  // ---- pointer drag-to-switch ----
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = springRef.current;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const btn = (e.target as HTMLElement).closest('button');
    if (btn === null) return;
    // r22: only option buttons start the drag/preview machinery — trailing
    // elements (e.g. a disclosure button) keep plain native click behavior.
    let isOption = false;
    for (const el of btnRefs.current.values()) {
      if (el === btn) { isOption = true; break; }
    }
    if (!isOption) return;
    pointerFocus(true);
    s.dragging = true;
    s.dragMoved = false;
    s.dragStartX = e.clientX;
    s.dragX = 0;
    const dr = containerRef.current?.getBoundingClientRect();
    s.dragPointerRel = dr ? e.clientX - dr.left - (containerRef.current?.clientLeft ?? 0) + (containerRef.current?.scrollLeft ?? 0) : null;
    pendingPreviewRef.current = valueRef.current;
    const g = valueRef.current === null ? null : geomFor(valueRef.current);
    if (g) {
      s.baseLeft = s.left;
      s.baseWidth = s.width;
      // Taken by the pill it stays under the finger where it was taken; from another word it comes to the finger.
      const at = s.dragPointerRel === null ? 0.5 : (s.dragPointerRel - s.left) / Math.max(1, s.width);
      s.grip = at >= 0 && at <= 1 ? at : 0.5;
    }
    // Let go outside, before it was a drag: nobody told the strip, and the pill hung on to the mouse afterwards.
    strayRef.current?.();
    const id = e.pointerId, stray = (u: PointerEvent) => {
      if (u.pointerId !== id) return;
      strayRef.current?.();
      if (springRef.current.dragging && !containerRef.current?.contains(u.target as Node)) cancelDrag();
    };
    window.addEventListener('pointerup', stray);
    window.addEventListener('pointercancel', stray);
    strayRef.current = () => {
      window.removeEventListener('pointerup', stray);
      window.removeEventListener('pointercancel', stray);
      strayRef.current = null;
    };
  };

  /** Nothing was chosen: back to the word it belongs to. */
  const cancelDrag = () => {
    const s = springRef.current;
    blurTab();
    pointerFocus(false);
    s.dragging = false;
    s.dragX = 0;
    pendingPreviewRef.current = null;
    setPendingVal(valueRef.current);
    if (valueRef.current !== null) snapTo(valueRef.current);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = springRef.current;
    if (!s.dragging) return;
    if (e.buttons === 0) return cancelDrag();
    s.dragX = e.clientX - s.dragStartX;
    if (Math.abs(s.dragX) > 4) {
      if (!s.dragMoved) {
        // A real drag is underway — capture the pointer now so moves keep
        // arriving outside the strip. Until then, button clicks stay native.
        s.dragMoved = true;
        try {
          containerRef.current?.setPointerCapture(e.pointerId);
        } catch {
          /* capture optional */
        }
      }
      // Live preview of the option the pointer is over (visual only) —
      // wrap-aware 2D hit testing (rows share X ranges when wrapped).
      const dr2 = containerRef.current?.getBoundingClientRect();
      s.dragPointerRel = dr2 ? e.clientX - dr2.left - (containerRef.current?.clientLeft ?? 0) + (containerRef.current?.scrollLeft ?? 0) : null;
      const overId = hitOptionFor(e.clientX, e.clientY);
      if (overId && overId !== pendingPreviewRef.current) {
        pendingPreviewRef.current = overId;
        setPendingVal(overId);
      }
      startLoop(s);
    }
  };

  const endDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = springRef.current;
    if (!s.dragging) return;
    strayRef.current?.();
    s.dragging = false;
    try {
      containerRef.current?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    s.dragX = 0;

    // The POINTER decides the target option — never the lagging pill.
    // Wrap-aware 2D hit testing: rows can share X ranges, so containment is
    // resolved per-button rect (x AND y); fallback = nearest 2D center.
    pendingPreviewRef.current = null;
    const opts = optionsRef.current;
    let best = opts.find((o) => !o.disabled) ?? opts[0];
    const hitId = hitOptionFor(e.clientX, e.clientY);
    if (hitId) {
      best = opts.find((o) => o.id === hitId) ?? best;
    } else {
      const cx = s.left + s.width / 2;
      const cy = s.top + s.height / 2;
      let bestDist = Infinity;
      for (const o of opts) {
        if (o.disabled) continue;
        const g = geomFor(o.id);
        if (!g) continue;
        const dx = g.left + g.width / 2 - cx;
        const dy = g.top + g.height / 2 - cy;
        const d = dx * dx + dy * dy;
        if (d < bestDist) {
          bestDist = d;
          best = o;
        }
      }
    }
    blurTab();
    pointerFocus(false);
    if (best.id !== valueRef.current) {
      commitSelect(best.id, false);
    } else {
      snapTo(best.id);
    }
    if (s.dragMoved) s.suppressClick = true;
    window.setTimeout(() => {
      s.suppressClick = false;
    }, 80);
  };

  const onContainerClick = (e: React.MouseEvent<HTMLDivElement>) => {
    const s = springRef.current;
    if (s.suppressClick) {
      e.preventDefault();
      e.stopPropagation();
    }
  };

  // Horizontal wheel / shift+wheel steps through options (throttled).
  const wheelAccRef = useRef(0);
  const pendingPreviewRef = useRef<T | null>(null);
  const onWheel = (e: WheelEvent) => {
    const horizontal = Math.abs(e.deltaX) > Math.abs(e.deltaY);
    if (!horizontal && !e.shiftKey) return;
    e.preventDefault();
    const now = Date.now();
    if (now - wheelAccRef.current < 130) return;
    const dir = (horizontal ? e.deltaX : e.deltaY) > 0 ? 1 : -1;
    const opts = optionsRef.current;
    const idx = opts.findIndex((o) => o.id === valueRef.current);
    // Step to the next enabled option in the given direction (skip disabled).
    let next = idx + dir;
    while (next >= 0 && next < opts.length && opts[next].disabled) next += dir;
    next = Math.max(0, Math.min(opts.length - 1, next));
    wheelAccRef.current = now;
    if (next !== idx && !opts[next].disabled) {
      const el = btnRefs.current.get(opts[next].id);
      pointerFocus(true);
      blurTab();
      commitSelect(opts[next].id, false, el ?? undefined);
      pointerFocus(false);
    }
  };

  // React listens to the wheel passively, so `preventDefault` there did nothing
  // except write an error to the console: the page scrolled along.
  const onWheelRef = useRef(onWheel);
  onWheelRef.current = onWheel;
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return undefined;
    const h = (e: WheelEvent) => onWheelRef.current(e);
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, []);

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    pointerFocus(false);
    const opts = optionsRef.current;
    const idx = opts.findIndex((o) => o.id === valueRef.current);
    let next = -1;
    if (e.key === 'ArrowRight') next = Math.min(opts.length - 1, idx + 1);
    else if (e.key === 'ArrowLeft') next = Math.max(0, idx - 1);
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = opts.length - 1;
    if (next >= 0 && next !== idx) {
      // Land on the nearest enabled option in the requested direction.
      const stepDir = next > idx ? 1 : -1;
      while (next >= 0 && next < opts.length && opts[next].disabled) next += stepDir;
      if (next < 0 || next >= opts.length) return;
      e.preventDefault();
      const el = btnRefs.current.get(opts[next].id);
      commitSelect(opts[next].id, false, el ?? undefined);
      el?.focus();
    }
  };

  // The same function every time: another one at each drawing would take the glass away and make it again.
  const applyRef = useRef(applyPill);
  applyRef.current = applyPill;
  const dropAt = useCallback((el: HTMLSpanElement | null) => {
    dropRef.current = el;
    if (!el) return undefined;
    const g = (glassRef.current = capsule(el));
    applyRef.current(springRef.current); // movement was just switched on, perhaps in the middle of one
    return () => {
      dropRef.current = glassRef.current = null;
      g.stop();
    };
  }, []);

  // Dynamic accent cross-fade: the overlay inside the pill (plain color) is
  // transitioned by CSS when the active option — and thus its accent — changes.
  const activeOption = options.find((o) => o.id === value);
  const accentStyle = activeOption?.accent
    ? {
        boxShadow: `0 0 0 1px color-mix(in srgb, ${activeOption.accent} 38%, transparent)`,
      }
    : undefined;
  const accentOverlay = activeOption?.accent
    ? `color-mix(in srgb, ${activeOption.accent} 30%, transparent)`
    : 'transparent';

  const padClass =
    size === 'xs'
      ? 'px-2.5 py-1.5 text-[11px]'
      : size === 'sm'
        ? 'px-3 py-1.5 text-xs'
        : 'px-3.5 py-2 text-xs sm:text-[13px]';

  const tabs = options.map((opt) => {
        const active = opt.id === pendingVal;
        const isHovered = hoveredId === opt.id;
        return (
          <motion.button
            key={opt.id}
            ref={(el) => {
              if (el) btnRefs.current.set(opt.id, el);
              else btnRefs.current.delete(opt.id);
            }}
            type="button"
            role="tab"
            aria-selected={opt.id === value}
            // One stop for Tab, then the arrows.
            tabIndex={opt.id === (value ?? options[0]?.id) ? 0 : -1}
            aria-disabled={opt.disabled || undefined}
            disabled={opt.disabled}
            title={opt.title}
            aria-label={opt.label ? undefined : opt.title}
            data-testid={opt.testId}
            onMouseEnter={() => setHoveredId(opt.id)}
            onClick={(e) => commitSelect(opt.id, e.detail > 0, e.currentTarget)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition-colors select-none ${padClass} ${
              fullWidth ? 'flex-1' : ''
            } ${
              opt.disabled
                ? 'opacity-35 cursor-not-allowed text-[var(--text-muted)]'
                : active
                  ? 'text-[var(--text-primary)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isHovered && !active && !reduced && (
              // On its own, not part of what surrounds it: a hint caught in
              // the middle of its glide kept a closing page or window waiting
              // for ever.
              <PresenceContext.Provider value={null}>
                <motion.span
                  layoutId={`${groupLayoutId}-hover`}
                  transition={{ type: 'spring', ...SPRING.quick }}
                  className="seg-hint absolute inset-0 rounded-xl bg-[var(--mat-interactive-hover-bg)] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] pointer-events-none"
                />
              </PresenceContext.Provider>
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
              {opt.icon}
              <span className="whitespace-nowrap">{opt.label}</span>
              {opt.badge !== undefined && (
                <span className="ml-0.5 px-1.5 py-0.5 text-[11px] rounded-full glass-track tabular-nums">
                  {opt.badge}
                </span>
              )}
            </span>
          </motion.button>
        );
      });

  return (
    <div
      ref={containerRef}
      role={trailing ? undefined : 'tablist'}
      data-surface="liquid-glass-segmented"
      onMouseLeave={() => setHoveredId(null)}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={cancelDrag}
      onLostPointerCapture={() => springRef.current.dragging && cancelDrag()}
      aria-label={trailing ? undefined : ariaLabel}
      style={{ touchAction: 'pan-y', ...style }}
      onClickCapture={onContainerClick}
      onKeyDown={onKeyDown}
      className={`liquid-segmented-strip relative inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl select-none ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {/* Spring indicator — transform/width driven by the RAF loop, never by React state */}
      <span
        ref={pillRef}
        aria-hidden="true"
        className={`liquid-active-pill absolute left-0 rounded-xl pointer-events-none will-change-transform ${
          activeOption?.accent && !fusionColors ? 'seg-accent-active' : ''
        }`}
        style={{
          transform: 'translate3d(0,0,0)',
          width: 0,
          top: 0,
          height: 0,
          // Never seen before it is placed: unplaced it is 8x0 at the corner.
          opacity: value === null || !springRef.current.placed ? 0 : 1,
          ...(fusionColors && !reduced ? {} : (accentStyle ?? {})),
        }}
      >
        <span
          className="seg-accent-overlay"
          style={
            fusionColors && !reduced
              ? { backgroundColor: 'transparent' }
              : { backgroundColor: accentOverlay }
          }
        />
        <span className="seg-sheen" aria-hidden="true" />
      </span>
      {!reduced && <span ref={dropAt} className="seg-drop" aria-hidden="true" style={{ opacity: value === null ? 0 : undefined }} />}
      {trailing ? <div role="tablist" aria-label={ariaLabel} className="contents">{tabs}</div> : tabs}
      {trailing}
    </div>
  );
}

export const GlassButton: React.FC<
  React.ButtonHTMLAttributes<HTMLButtonElement> & {
    children?: React.ReactNode;
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'tinted';
    size?: 'sm' | 'md' | 'lg';
    loading?: boolean;
    icon?: React.ReactNode;
    testId?: string;
  }
> = ({
  children,
  variant = 'secondary',
  size = 'md',
  disabled = false,
  loading = false,
  icon,
  type = 'button',
  className = '',
  onClick,
  title,
  testId,
  ...rest
}) => {
  const [pulseKey, setPulseKey] = useState(0);
  const reduced = isMotionDisabled();
  const self = useRef<HTMLButtonElement>(null);
  // A primary button is a filled pane that bends what is behind it at its
  // edge, while it is on screen (utils/pointerLight.ts). The other variants
  // wear the same pane drawn, so a page of them stays light; they are not
  // registered at all, because registering "no" is a veto, and one filled
  // pane on a page with no primary (home) still bends.
  useEffect(
    () => (variant === 'primary' ? heroGlass(self.current, !disabled && !loading) : undefined),
    [variant, disabled, loading],
  );

  const sizeStyles = {
    sm: 'px-3 py-1.5 text-xs rounded-xl gap-1.5',
    md: 'px-4 py-2 text-sm rounded-xl gap-2',
    lg: 'px-5 py-2.5 text-sm rounded-xl gap-2 font-semibold',
  }[size];

  const variantStyles = {
    primary: 'accent-glow-btn font-semibold',
    tinted: 'liquid-cta-tinted font-medium',
    secondary:
      'nexus-card-standard nexus-card-standard-interactive text-[var(--text-primary)] font-medium',
    danger: 'tone-danger-badge hover:opacity-90 font-medium',
    ghost:
      'bg-transparent glass-hover text-[var(--text-secondary)] hover:text-[var(--text-primary)]',
  }[variant];

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (!reduced && !disabled && !loading) {
      setPulseKey((k) => k + 1);
    }
    onClick?.(e);
  };

  return (
    <motion.button
      ref={self}
      type={type}
      title={title}
      data-testid={testId}
      disabled={disabled || loading}
      onClick={handleClick}
      whileHover={
        reduced || disabled || loading ? undefined : { scale: 1.02 }
      }
      whileTap={
        reduced || disabled || loading ? undefined : { scale: 0.962, y: 0.5 }
      }
      animate={
        !reduced && pulseKey > 0
          ? { scale: [1, 0.962, 1.014, 1] }
          : undefined
      }
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      data-variant={variant}
      data-size={size}
      className={`nx-btn relative overflow-hidden inline-flex items-center justify-center transition-colors duration-150 select-none disabled:pointer-events-none ${sizeStyles} ${variantStyles} ${className}`}
      {...(rest as Record<string, unknown>)}
    >
      {!reduced && pulseKey > 0 && (
        <motion.span
          key={pulseKey}
          aria-hidden="true"
          initial={{ opacity: 0.34, scale: 0.72 }}
          animate={{ opacity: 0, scale: 1.35 }}
          transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
          className="pointer-events-none absolute inset-0 rounded-xl"
          style={{
            background:
              'radial-gradient(circle at 50% 50%, rgba(255, 255, 255, 0.38) 0%, transparent 72%)',
          }}
        />
      )}
      {loading ? (
        <Busy size={16} className="relative z-10" />
      ) : (
        icon && <span className="relative z-10 inline-flex items-center justify-center shrink-0">{icon}</span>
      )}
      {children && <span className="relative z-10 inline-flex items-center gap-1.5">{children}</span>}
    </motion.button>
  );
};

export const StatusBadge: React.FC<{
  label: string;
  tone?: 'accent' | 'success' | 'warning' | 'danger' | 'neutral';
  pulse?: boolean;
  className?: string;
}> = ({ label, tone = 'neutral', pulse = false, className = '' }) => {
  const styles = {
    accent: 'accent-pill',
    success: 'tone-success-badge',
    warning: 'tone-warning-badge',
    danger: 'tone-danger-badge',
    neutral:
      'glass-track text-[var(--text-secondary)] border border-[var(--solid-card-border)]',
  }[tone];

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide whitespace-nowrap shrink-0 ${styles} ${className}`}
    >
      {pulse && <span className="h-1.5 w-1.5 rounded-full bg-current animate-ping" />}
      {label}
    </span>
  );
};

export const Badge: React.FC<{
  children: React.ReactNode;
  tone?:
    | 'blue'
    | 'cyan'
    | 'green'
    | 'amber'
    | 'red'
    | 'violet'
    | 'accent'
    | 'success'
    | 'warning'
    | 'danger'
    | 'neutral';
  pulse?: boolean;
  className?: string;
}> = ({ children, tone = 'neutral', pulse = false, className = '' }) => {
  const styles: Record<string, string> = {
    blue: 'tone-info-badge',
    cyan: 'accent-pill',
    green: 'tone-success-badge',
    amber: 'tone-warning-badge',
    red: 'tone-danger-badge',
    violet: 'tone-info-badge',
    accent: 'accent-pill',
    success: 'tone-success-badge',
    warning: 'tone-warning-badge',
    danger: 'tone-danger-badge',
    neutral:
      'glass-track text-[var(--text-secondary)] border border-[var(--solid-card-border)]',
  };

  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold tracking-wide whitespace-nowrap shrink-0 ${styles[tone] || styles.neutral} ${className}`}
    >
      {pulse && <span className="h-1.5 w-1.5 rounded-full bg-current animate-ping" />}
      {children}
    </span>
  );
};

export const SectionHeader: React.FC<{
  title: string;
  subtitle?: string;
  icon?: React.ReactNode;
  actions?: React.ReactNode;
}> = ({ title, subtitle, icon, actions }) => (
  <div className="flex flex-wrap items-center justify-between gap-4">
    <div className="flex items-center gap-3.5">
      {icon && (
        <div
          data-header-emblem="true"
          className="nexus-module-header-badge"
        >
          {icon}
        </div>
      )}
      <div>
        <h2 className="nexus-heading-lg">{title}</h2>
        {subtitle && (
          <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
        )}
      </div>
    </div>
    {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
  </div>
);

/**
 * Circular Radial Progress Ring for Hardware & Capacity Telemetry
 */
export const RadialGaugeRing: React.FC<{
  value: number | null;
  max?: number;
  size?: number;
  strokeWidth?: number;
  color?: string;
  label?: string;
  sublabel?: string;
}> = ({
  value,
  max = 100,
  size = 64,
  strokeWidth = 6,
  color = 'var(--nexus-accent)',
  label,
  sublabel,
}) => {
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const clampedPct =
    value === null || !Number.isFinite(value)
      ? 0
      : Math.max(0, Math.min(100, (value / Math.max(max, 1e-6)) * 100));
  const strokeDashoffset = circumference - (clampedPct / 100) * circumference;

  return (
    <div
      className="relative inline-flex items-center justify-center shrink-0 select-none"
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--glass-track)"
          strokeWidth={strokeWidth}
        />
        {value !== null && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={strokeWidth}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={strokeDashoffset}
            className="transition-[stroke-dashoffset] duration-300 ease-out"
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center leading-none">
        <span className="text-[12px] font-bold tabular-nums text-[var(--text-primary)]">
          {label ?? (value !== null ? `${Math.round(clampedPct)}%` : 'N/A')}
        </span>
        {sublabel && (
          <span className="text-[11px] text-[var(--text-muted)] mt-0.5 uppercase tracking-wider">
            {sublabel}
          </span>
        )}
      </div>
    </div>
  );
};

export const AreaSparkline: React.FC<{
  values: number[];
  max?: number;
  color?: string;
  height?: number;
  idSuffix?: string;
}> = ({ values, max, color = 'var(--nexus-accent)', height = 76, idSuffix = 'spark' }) => {
  const width = 360;
  const pts = values.length >= 2 ? values : [0, ...(values.length === 1 ? values : [0])];
  const peak = max ?? Math.max(...pts, 1);
  const stepX = width / Math.max(pts.length - 1, 1);

  const coords = pts.map((v, idx) => {
    const clamped = Math.min(Math.max(v, 0), peak);
    const x = idx * stepX;
    const y = height - 6 - (clamped / peak) * (height - 14);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });

  const linePath = `M ${coords.join(' L ')}`;
  const areaPath = `${linePath} L ${width},${height} L 0,${height} Z`;
  const gradId = `nexus_grad_${idSuffix}`;

  return (
    <svg
      viewBox={`0 0 ${width} ${height}`}
      preserveAspectRatio="none"
      className="w-full overflow-visible"
      style={{ height }}
    >
      <defs>
        <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.34" />
          <stop offset="100%" stopColor={color} stopOpacity="0.0" />
        </linearGradient>
      </defs>
      <path d={areaPath} fill={`url(#${gradId})`} />
      <path
        d={linePath}
        fill="none"
        stroke={color}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
};

/**
 * Multi-Series Real-Time Telemetry Chart with Axes, Legend, Hover Crosshair & Window Selector
 */
export interface TelemetryChartSeries {
  id: string;
  label: string;
  color: string;
  values: (number | null)[];
  fill?: boolean;
}

export type TelemetryTimeRange = '30s' | '1m' | '2m' | 'max';

export const MultiSeriesTelemetryChart: React.FC<{
  timestampsMs?: number[];
  series: TelemetryChartSeries[];
  max?: number;
  unit?: string;
  formatValue?: (val: number) => string;
  height?: number;
  timeRange?: TelemetryTimeRange;
  onTimeRangeChange?: (range: TelemetryTimeRange) => void;
  sampleIntervalSec?: number;
  idSuffix?: string;
}> = ({
  timestampsMs,
  series,
  max,
  unit = '%',
  formatValue,
  height = 176,
  timeRange = '1m',
  onTimeRangeChange,
  sampleIntervalSec = 1.5,
  idSuffix = 'multi',
}) => {
  const [focus, setFocus] = useState<string | null>(null);
  const windowMs = RANGE_MS[timeRange];
  const stamps = useMemo(() => {
    if (timestampsMs?.length) return timestampsMs;
    const n = Math.max(0, ...series.map((s) => s.values.length));
    const now = Date.now();
    return Array.from({ length: n }, (_, i) => now - (n - 1 - i) * sampleIntervalSec * 1000);
  }, [timestampsMs, series, sampleIntervalSec]);

  const fmt = (v: number | null): string => {
    if (v === null || !Number.isFinite(v)) return 'Unavailable';
    return formatValue ? formatValue(v) : `${v.toFixed(1)}${unit}`;
  };
  const from = windowMs ? (stamps[stamps.length - 1] ?? 0) - windowMs : -Infinity;
  const stats = series.map((s) => {
    const seen: number[] = [];
    s.values.forEach((v, i) => {
      if (typeof v === 'number' && Number.isFinite(v) && stamps[i] >= from) seen.push(v);
    });
    if (!seen.length) return { current: null, avg: null, peak: null };
    return {
      current: seen[seen.length - 1],
      avg: seen.reduce((a, b) => a + b, 0) / seen.length,
      peak: Math.max(...seen),
    };
  });

  return (
    <div className="space-y-3 select-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2" onPointerLeave={() => setFocus(null)}>
          {series.map((s, idx) => {
            const st = stats[idx];
            return (
              <div
                key={s.id}
                onPointerEnter={() => setFocus(series.length > 1 ? s.id : null)}
                className="solid-surface-subtle rounded-xl px-3 py-1.5 flex items-center gap-2.5 text-xs"
              >
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: s.color }} />
                <span className="font-semibold text-[var(--text-primary)]">{s.label}</span>
                <span className="font-bold tabular-nums text-[var(--text-primary)]">{fmt(st.current)}</span>
                {st.avg !== null && st.peak !== null && (
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums hidden sm:inline">
                    average {fmt(st.avg)}, peak {fmt(st.peak)}
                  </span>
                )}
              </div>
            );
          })}
        </div>

        {onTimeRangeChange && (
          <div className="inline-flex items-center gap-1 p-0.5 rounded-lg solid-surface-subtle">
            {(['30s', '1m', '2m', 'max'] as TelemetryTimeRange[]).map((r) => (
              <button
                key={r}
                type="button"
                aria-pressed={timeRange === r}
                onClick={() => onTimeRangeChange(r)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold transition-colors ${
                  timeRange === r
                    ? 'accent-pill'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {RANGE_LABEL[r]}
              </button>
            ))}
          </div>
        )}
      </div>
      <LiveChart
        timestamps={stamps}
        series={series.map((s) => ({ ...s, fill: s.fill !== false }))}
        windowMs={windowMs}
        max={max}
        format={(v) => fmt(v)}
        formatAxis={formatValue ?? ((v) => `${Math.round(v)}${unit}`)}
        height={height}
        emphasis={focus}
        label={series.map((s) => s.label).join(', ')}
        testId={`chart-${idSuffix}`}
      />
    </div>
  );
};

const RANGE_MS: Record<TelemetryTimeRange, number | undefined> = {
  '30s': 30_000,
  '1m': 60_000,
  '2m': 120_000,
  max: undefined,
};
const RANGE_LABEL: Record<TelemetryTimeRange, string> = {
  '30s': '30 s',
  '1m': '1 min',
  '2m': '2 min',
  max: 'All',
};

export const SpecRow: React.FC<{
  label: string;
  value: string | number | null | undefined;
  mono?: boolean;
  copyable?: boolean;
  unavailableLabel?: string;
}> = ({
  label,
  value,
  mono = false,
  copyable = false,
  unavailableLabel = 'Unavailable',
}) => {
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const hasValue =
    value !== null && value !== undefined && String(value).trim().length > 0;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handleCopy = () => {
    if (!hasValue) return;
    navigator.clipboard?.writeText(String(value)).catch(() => {});
    setCopied(true);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = window.setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 1400);
  };

  return (
    <div className="py-2.5 px-3 rounded-xl solid-surface-subtle flex items-center justify-between gap-3 text-xs">
      <span className="text-[var(--text-muted)] font-medium shrink-0">{label}</span>
      {hasValue ? (
        <div className="flex items-center gap-2 min-w-0">
          <span
            className={`font-semibold text-[var(--text-primary)] truncate text-right ${
              mono ? 'font-mono text-[11px]' : 'tabular-nums'
            }`}
            title={String(value)}
          >
            {value}
          </span>
          {copyable && (
            <button
              type="button"
              onClick={handleCopy}
              title="Copy value"
              className="p-1 rounded-md glass-hover text-[var(--text-muted)] hover:text-[var(--nexus-accent-ink)] shrink-0"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      ) : (
        <StatusBadge label={unavailableLabel} tone="neutral" />
      )}
    </div>
  );
};

/**
 * Smooth GPU-composited sub-tab / mode transition wrapper with stagger cascade
 */
export const AnimatedTabViewport: React.FC<{
  activeKey: string;
  children: React.ReactNode;
  className?: string;
}> = ({ activeKey, children, className = '' }) => {
  const vpRef = useRef<HTMLDivElement | null>(null);
  const reduced = isMotionDisabled();

  useLayoutEffect(() => {
    if (reduced) return;
    return runStaggerCascade(vpRef.current, 'subtab', false);
  }, [activeKey, reduced]);

  return (
    <motion.div
      ref={vpRef}
      key={activeKey}
      initial={false}
      animate={{ opacity: 1, y: 0 }}
      transition={
        reduced
          ? { duration: 0 }
          : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
      }
      className={className}
    >
      {children}
    </motion.div>
  );
};

/**
 * Expandable Technical Detail Panel
 */
export const ExpandableGlassPanel: React.FC<{
  title: string;
  subtitle?: string;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
  testId?: string;
}> = ({ title, subtitle, badge, defaultOpen = false, children, testId }) => {
  const [open, setOpen] = useState(defaultOpen);
  const reduced = isMotionDisabled();
  return (
    <div
      data-testid={testId}
      data-material-role="standard"
      className="nexus-card-standard rounded-2xl overflow-hidden"
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left glass-hover transition-colors"
      >
        <div className="min-w-0">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-semibold text-[var(--text-primary)]">
              {title}
            </span>
            {badge}
          </div>
          {subtitle && (
            <p className="text-xs text-[var(--text-muted)] mt-0.5 truncate">
              {subtitle}
            </p>
          )}
        </div>
        <ChevronDown
          className={`w-4 h-4 text-[var(--text-muted)] shrink-0 transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            initial={reduced ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={reduced ? undefined : { height: 0, opacity: 0 }}
            transition={
              reduced
                ? { duration: 0 }
                : { duration: 0.22, ease: [0.22, 1, 0.36, 1] }
            }
            className="overflow-hidden"
          >
            <div className="px-5 pb-4 pt-2 border-t border-[var(--mat-standard-border)]">
              {children}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

/**
 * Consistent NEXUS Empty State Panel
 */
export const EmptyStatePanel: React.FC<{
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
  className?: string;
}> = ({ icon, title, description, action, className = '' }) => (
  <div
    className={`py-8 px-4 rounded-2xl solid-surface-subtle flex flex-col items-center justify-center text-center ${className}`}
  >
    <div className="w-11 h-11 rounded-2xl accent-pill flex items-center justify-center mb-3">
      {icon}
    </div>
    <div className="text-sm font-semibold text-[var(--text-primary)]">{title}</div>
    <p className="text-xs text-[var(--text-muted)] max-w-md mt-1 leading-relaxed">
      {description}
    </p>
    {action && <div className="mt-4">{action}</div>}
  </div>
);

/** Open dialogs, oldest first. Keys belong to the last one only. */
const openDialogs: object[] = [];
export const isDialogOpen = (): boolean => openDialogs.length > 0;

const WRITTEN = 'textarea, input:not([type]), input:is([type="text"], [type="password"], [type="email"], [type="url"], [type="tel"], [type="number"], [type="search"])';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export const GlassModal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
  preventClose?: boolean;
  testId?: string;
  /** There is something in here that would be lost. Left out, text typed inside counts
   *  by itself; `false` is for a search or a quick check, where nothing is lost. */
  unsaved?: boolean;
}> = ({
  open,
  title,
  subtitle,
  unsaved,
  onClose,
  children,
  maxWidth = 'max-w-lg',
  preventClose = false,
  testId,
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const still = isMotionDisabled();
  // Something written is never thrown away by accident: not by a click beside the
  // window, not by Escape, not by F5. Only the cross and the buttons close it then.
  const written = useRef(false);
  const pressedOutside = useRef(false);
  if (!open) written.current = false;
  const unsavedRef = useRef(unsaved);
  unsavedRef.current = unsaved;
  const keeps = () => unsavedRef.current ?? (written.current && [...(dialogRef.current?.querySelectorAll<HTMLInputElement>(WRITTEN) ?? [])].some((el) => el.value.trim() !== ''));
  const leave = () => {
    if (!keeps()) return onCloseRef.current();
    if (!isMotionDisabled()) dialogRef.current?.animate([{ scale: 1 }, { scale: 1.018 }, { scale: 1 }], { duration: 260, easing: 'cubic-bezier(0.3, 0, 0.2, 1)' });
    return undefined;
  };
  // The window comes out of the button that was pressed.
  const from = useRef({ x: 0, y: 12 });
  /** or out of a picture, and back into it (utils/zoom.ts) */
  const zoom = useRef<{ x: number; y: number; scale: number } | null>(null);

  // A clock takes the window away, not the end of an animation. Waiting for
  // the animation left, about once in thirty times, an invisible layer behind
  // that swallowed every click.
  const [here, setHere] = useState(false);
  if (open && !here) {
    const p = lastPress();
    zoom.current = takeZoom(maxWidth);
    from.current = zoom.current ? { x: zoom.current.x, y: zoom.current.y } : p ? { x: (p.x - window.innerWidth / 2) * 0.32, y: (p.y - window.innerHeight / 2) * 0.32 } : { x: 0, y: 12 };
    setHere(true);
  }
  useEffect(() => {
    if (open || !here) return undefined;
    const t = window.setTimeout(() => setHere(false), still ? 0 : 230);
    return () => window.clearTimeout(t);
  }, [open, here, still]);
  // While it fades it keeps showing what it showed.
  const kept = useRef({ title, subtitle, children, maxWidth, preventClose, testId });
  if (open) kept.current = { title, subtitle, children, maxWidth, preventClose, testId };
  const shown = kept.current;

  useLayoutEffect(() => {
    if (!open) return undefined;
    const me = {};
    openDialogs.push(me);
    const before = document.activeElement as HTMLElement | null;
    if (dialogRef.current && !dialogRef.current.contains(before)) {
      dialogRef.current.focus({ preventScroll: true });
    }
    const onKey = (e: KeyboardEvent) => {
      // With a confirmation on top of a dialog, Escape used to close both.
      if (openDialogs[openDialogs.length - 1] !== me) return;
      if (e.key === 'Escape' && !preventClose) {
        e.stopPropagation();
        leave();
        return;
      }
      const reload = e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r') || (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'));
      if (reload && keeps()) {
        e.preventDefault();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      // Tab stays inside: the page behind is covered.
      const stops = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (!stops.length) return;
      const first = stops[0];
      const last = stops[stops.length - 1];
      const here = document.activeElement;
      if (e.shiftKey && (here === first || here === dialogRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && here === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      openDialogs.splice(openDialogs.indexOf(me), 1);
      if (before?.isConnected && before !== document.body) before.focus({ preventScroll: true });
    };
  }, [open, preventClose]);

  if (typeof document === 'undefined' || !here) return null;
  return createPortal(
    <motion.div
      initial={still ? false : { opacity: 0 }}
      animate={{ opacity: open ? 1 : 0 }}
      transition={{ duration: still ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 nexus-modal-backdrop"
      style={open ? undefined : { pointerEvents: 'none' }}
      aria-hidden={open ? undefined : true}
      onPointerDown={(e) => (pressedOutside.current = e.target === e.currentTarget)}
      onClick={(e) => {
        // Text selected with the mouse, or a scrollbar let go beside the window, ends
        // in a "click" out here. Only a press that also began here closes it.
        const meant = pressedOutside.current && e.target === e.currentTarget;
        pressedOutside.current = false;
        if (open && !preventClose && meant) leave();
      }}
    >
      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={shown.title}
        data-testid={shown.testId}
        data-surface="liquid-glass-modal"
        data-material-role="floating"
        initial={still ? false : { opacity: 0, scale: zoom.current?.scale ?? 0.8, ...from.current }}
        animate={open ? { opacity: 1, scale: 1, x: 0, y: 0 } : zoom.current ? { opacity: 0, ...zoom.current } : { opacity: 0, scale: 0.9, x: from.current.x * 0.4, y: from.current.y * 0.4 }}
        transition={still ? { duration: 0 } : open ? { type: 'spring', ...(zoom.current ? SPRING.move : SPRING.quick), opacity: { duration: 0.16 } } : { duration: 0.2, ease: zoom.current ? [0.32, 0.72, 0, 1] : [0.4, 0, 1, 1] }}
        className={`nx-modal nexus-floating-surface rounded-2xl w-full ${shown.maxWidth} outline-hidden`}
        onClick={(e) => e.stopPropagation()}
        onInput={(e) => {
          if ((e.target as HTMLElement).matches(WRITTEN)) written.current = true;
        }}
      >
        <div className="nx-modal-head">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold tracking-tight">{shown.title}</h3>
            {shown.subtitle && <p className="text-xs text-[var(--text-muted)] mt-0.5">{shown.subtitle}</p>}
          </div>
          {!shown.preventClose && (
            <button
              type="button"
              aria-label="Close dialog"
              onClick={() => onCloseRef.current()}
              className="p-1.5 -mr-1.5 rounded-lg glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="nx-modal-body">{shown.children}</div>
      </motion.div>
    </motion.div>,
    document.body
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  confirmTestId?: string;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  danger = true,
  confirmTestId,
  onConfirm,
  onCancel,
}) => (
  <GlassModal open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{message}</p>
    <div className="flex items-center justify-end gap-2.5 pt-2">
      <GlassButton variant="ghost" onClick={onCancel}>
        {cancelLabel}
      </GlassButton>
      <GlassButton
        variant={danger ? 'danger' : 'primary'}
        testId={confirmTestId}
        onClick={() => {
          onConfirm();
          onCancel();
        }}
      >
        {confirmLabel}
      </GlassButton>
    </div>
  </GlassModal>
);

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

/** For what is not needed to go on (the living background, the About window): if it fails, it is not there. */
export class Quiet extends React.Component<{ wanted?: boolean; instead?: React.ReactNode; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  // Asked for by name, it is worth reading the page again.
  componentDidCatch(e: Error) {
    if (this.props.wanted && isMissing(e)) readAgain();
  }
  componentDidUpdate(before: { wanted?: boolean }) {
    if (this.state.failed && this.props.wanted && !before.wanted) this.setState({ failed: false });
  }
  render() {
    return this.state.failed ? (this.props.instead ?? null) : this.props.children;
  }
}

/** Around the whole page: whatever breaks, there is a window with words and a way back, never an empty one. */
export class WholePage extends React.Component<{ children: React.ReactNode }, { why: string | null }> {
  state: { why: string | null } = { why: null };
  static getDerivedStateFromError(e: Error) {
    return { why: e?.message || 'Unknown' };
  }
  componentDidCatch(e: Error) {
    if (isMissing(e)) readAgain();
  }
  render() {
    if (this.state.why === null) return this.props.children;
    return (
      <main className="nx-stopped" data-testid="whole-page-stopped" role="alert">
        <img src={NEXUS_MARK} alt="" width={64} height={64} />
        <h1>NEXUS has to start again</h1>
        <p>Your files, lists and downloads are as they were.</p>
        <button type="button" className="rw-btn" data-main autoFocus onClick={() => window.location.reload()}>Start again</button>
        <details>
          <summary>What happened</summary>
          {this.state.why}
        </details>
      </main>
    );
  }
}

export class ModuleErrorBoundary extends React.Component<
  { moduleKey: string; children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { moduleKey: string; children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error in module.',
    };
  }

  componentDidCatch(e: Error) {
    if (isMissing(e)) readAgain();
  }

  componentDidUpdate(prevProps: { moduleKey: string }) {
    if (prevProps.moduleKey !== this.props.moduleKey && this.state.hasError) {
      this.setState({ hasError: false, errorMessage: '' });
    }
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          data-testid="module-error-boundary"
          data-material-role="standard"
          className="nexus-card-standard rounded-2xl p-8 max-w-xl mx-auto my-8 text-center space-y-4"
        >
          <div className="w-12 h-12 rounded-2xl bg-rose-500/15 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-6 h-6" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold">This page stopped</h3>
            <p className="text-sm text-[var(--text-secondary)]">{isMissing(this.state.errorMessage) ? 'A part of it did not arrive. NEXUS may have been updated or closed.' : 'Your files and lists are as they were. Open it again; the rest of NEXUS goes on.'}</p>
            <details className="text-xs text-[var(--text-muted)] break-words">
              <summary>What happened</summary>
              {this.state.errorMessage}
            </details>
          </div>
          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => (isMissing(this.state.errorMessage) ? window.location.reload() : this.setState({ hasError: false, errorMessage: '' }))}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Open it again
          </GlassButton>
        </div>
      );
    }
    return this.props.children;
  }
}
