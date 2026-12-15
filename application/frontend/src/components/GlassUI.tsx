import React, {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, Check, ChevronDown, Copy, RefreshCw, X } from 'lucide-react';
import { NEXUS_MARK_DATA_URI } from '../assets/nexusLogo';
import { formatBytes as clientFormatBytes } from '../api/client';

export { clientFormatBytes as formatBytes };

export const APPLE_SPRING_SNAPPY = {
  type: 'spring' as const,
  stiffness: 440,
  damping: 32,
  mass: 0.72,
};

export const APPLE_SPRING_SIDEBAR = {
  type: 'spring' as const,
  stiffness: 380,
  damping: 34,
  mass: 0.8,
};

export function isMotionDisabled(): boolean {
  if (typeof document === 'undefined') return false;
  return document.documentElement.getAttribute('data-user-motion-off') === 'true';
}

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
 * Stagger Cascade Opening Stage for every NEXUS tool
 */
export const ToolCascadeStage: React.FC<{
  moduleKey: string;
  isExitingLeadIn?: boolean;
  subtle?: boolean;
  children: React.ReactNode;
}> = ({ moduleKey, isExitingLeadIn = false, subtle = false, children }) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const reduced = isMotionDisabled();

  useLayoutEffect(() => {
    if (reduced) return;
    return runStaggerCascade(stageRef.current, 'tool', subtle);
  }, [moduleKey, reduced, subtle]);

  return (
    <motion.div
      ref={stageRef}
      key={moduleKey}
      initial={false}
      animate={
        reduced
          ? { opacity: 1, scale: 1, y: 0 }
          : isExitingLeadIn
            ? { opacity: 0.62, scale: 0.994, y: -3 }
            : { opacity: 1, scale: 1, y: 0 }
      }
      transition={
        reduced
          ? { duration: 0 }
          : isExitingLeadIn
            ? { duration: 0.072, ease: [0.4, 0, 1, 1] }
            : { duration: 0.2, ease: [0.22, 1, 0.36, 1] }
      }
    >
      {children}
    </motion.div>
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
    initial={{ opacity: 0, scale: 0.94 }}
    animate={{ opacity: 1, scale: 1 }}
    whileHover={interactive && !isMotionDisabled() ? { scale: 1.05, y: -1 } : undefined}
    whileTap={interactive && !isMotionDisabled() ? { scale: 0.96 } : undefined}
    transition={{ type: 'spring', stiffness: 420, damping: 28 }}
    style={{ width: size, height: size }}
    className={`relative shrink-0 select-none inline-flex items-center justify-center leading-none align-middle ${className}`}
  >
    {processing && (
      <span className="absolute -inset-1 rounded-[26%] bg-sky-500/35 blur-md animate-pulse pointer-events-none" />
    )}
    <img
      src={NEXUS_MARK_DATA_URI}
      alt="NEXUS"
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
export interface SegmentedOption<T extends string> {
  id: T;
  label: string;
  icon?: React.ReactNode;
  badge?: string | number;
  testId?: string;
}

export function SegmentedGlassBar<T extends string>({
  options,
  value,
  onChange,
  layoutId,
  size = 'md',
  className = '',
  fullWidth = false,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (next: T) => void;
  layoutId?: string;
  size?: 'xs' | 'sm' | 'md';
  className?: string;
  fullWidth?: boolean;
}) {
  const autoId = useId();
  const groupLayoutId = layoutId || `seg-pill-${autoId}`;
  const reduced = isMotionDisabled();
  const [hoveredId, setHoveredId] = useState<T | null>(null);
  const [pendingVal, setPendingVal] = useState<T>(value);
  const switchTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPendingVal(value);
  }, [value]);

  useEffect(() => {
    return () => {
      if (switchTimerRef.current !== null) {
        window.clearTimeout(switchTimerRef.current);
      }
    };
  }, []);

  const handleSelect = (nextId: T, el: HTMLButtonElement, isPointerClick: boolean) => {
    if (isPointerClick) {
      el.blur();
    }
    if (reduced || nextId === value) {
      setPendingVal(nextId);
      onChange(nextId);
      return;
    }
    // Slight tactile lead-in so the liquid active pill visibly glides first
    setPendingVal(nextId);
    if (switchTimerRef.current !== null) {
      window.clearTimeout(switchTimerRef.current);
    }
    switchTimerRef.current = window.setTimeout(() => {
      switchTimerRef.current = null;
      onChange(nextId);
    }, 48);
  };

  const padClass =
    size === 'xs'
      ? 'px-2.5 py-1.5 text-[11.5px]'
      : size === 'sm'
        ? 'px-3 py-1.5 text-xs'
        : 'px-3.5 py-2 text-xs sm:text-[13px]';

  return (
    <div
      role="tablist"
      data-surface="liquid-glass-segmented"
      onMouseLeave={() => setHoveredId(null)}
      className={`liquid-segmented-strip inline-flex flex-wrap items-center gap-1 p-1 rounded-2xl ${
        fullWidth ? 'w-full' : ''
      } ${className}`}
    >
      {options.map((opt) => {
        const active = opt.id === pendingVal;
        const isHovered = hoveredId === opt.id;
        return (
          <motion.button
            key={opt.id}
            type="button"
            role="tab"
            aria-selected={opt.id === value}
            data-testid={opt.testId}
            whileTap={reduced ? undefined : { scale: 0.965 }}
            transition={APPLE_SPRING_SNAPPY}
            onMouseEnter={() => setHoveredId(opt.id)}
            onClick={(e) => handleSelect(opt.id, e.currentTarget, e.detail > 0)}
            className={`relative inline-flex items-center justify-center gap-1.5 rounded-xl font-semibold transition-colors select-none ${padClass} ${
              fullWidth ? 'flex-1' : ''
            } ${
              active
                ? 'text-[var(--text-primary)]'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            {isHovered && !active && !reduced && (
              <motion.span
                layoutId={`${groupLayoutId}-hover`}
                transition={{ type: 'spring', stiffness: 460, damping: 34, mass: 0.65 }}
                className="absolute inset-0 rounded-xl bg-[var(--mat-interactive-hover-bg)] pointer-events-none"
              />
            )}
            {active && (
              <motion.span
                layoutId={groupLayoutId}
                transition={
                  reduced
                    ? { duration: 0 }
                    : { type: 'spring', stiffness: 410, damping: 32, mass: 0.75 }
                }
                className="liquid-active-pill absolute inset-0 rounded-xl pointer-events-none"
              />
            )}
            <span className="relative z-10 inline-flex items-center justify-center gap-1.5">
              {opt.icon}
              <span className="whitespace-nowrap">{opt.label}</span>
              {opt.badge !== undefined && (
                <span className="ml-0.5 px-1.5 py-0.5 text-[10px] rounded-full glass-track tabular-nums">
                  {opt.badge}
                </span>
              )}
            </span>
          </motion.button>
        );
      })}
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
      type={type}
      title={title}
      data-testid={testId}
      disabled={disabled || loading}
      onClick={handleClick}
      whileHover={
        reduced || disabled || loading ? undefined : { y: -1.5, scale: 1.012 }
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
      className={`relative overflow-hidden inline-flex items-center justify-center transition-colors duration-150 select-none disabled:opacity-45 disabled:pointer-events-none ${sizeStyles} ${variantStyles} ${className}`}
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
        <span className="relative z-10 h-4 w-4 rounded-full border-2 border-current border-t-transparent animate-spin shrink-0" />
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
          <span className="text-[9px] text-[var(--text-muted)] mt-0.5 uppercase tracking-wider">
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
  const autoId = useId().replace(/:/g, '');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const windowCount = useMemo(() => {
    if (timeRange === '30s') return Math.max(8, Math.round(30 / sampleIntervalSec));
    if (timeRange === '1m') return Math.max(12, Math.round(60 / sampleIntervalSec));
    if (timeRange === '2m') return Math.max(20, Math.round(120 / sampleIntervalSec));
    return 240;
  }, [timeRange, sampleIntervalSec]);

  const slicedSeries = useMemo(
    () =>
      series.map((s) => ({
        ...s,
        values: s.values.slice(-windowCount),
      })),
    [series, windowCount]
  );

  const slicedTimestamps = useMemo(
    () => (timestampsMs ? timestampsMs.slice(-windowCount) : []),
    [timestampsMs, windowCount]
  );

  const pointCount = Math.max(2, ...slicedSeries.map((s) => s.values.length));

  const computedMax = useMemo(() => {
    if (max !== undefined) return Math.max(max, 1);
    let highest = 1;
    for (const s of slicedSeries) {
      for (const v of s.values) {
        if (v !== null && Number.isFinite(v) && v > highest) {
          highest = v;
        }
      }
    }
    return highest * 1.12;
  }, [max, slicedSeries]);

  const fmt = (v: number | null): string => {
    if (v === null || !Number.isFinite(v)) return 'Unavailable';
    if (formatValue) return formatValue(v);
    return `${v.toFixed(1)}${unit}`;
  };

  const svgWidth = 680;
  const padLeft = 48;
  const padRight = 10;
  const padTop = 10;
  const padBottom = 22;
  const plotW = svgWidth - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const statsPerSeries = useMemo(
    () =>
      slicedSeries.map((s) => {
        const valid = s.values.filter(
          (v): v is number => v !== null && Number.isFinite(v)
        );
        if (valid.length === 0) {
          return { current: null, avg: null, peak: null };
        }
        const current = valid[valid.length - 1];
        const sum = valid.reduce((acc, n) => acc + n, 0);
        const avg = sum / valid.length;
        const peak = Math.max(...valid);
        return { current, avg, peak };
      }),
    [slicedSeries]
  );

  const elapsedSpanSec = useMemo(() => {
    if (slicedTimestamps.length >= 2) {
      return Math.max(
        2,
        Math.round(
          (slicedTimestamps[slicedTimestamps.length - 1] - slicedTimestamps[0]) / 1000
        )
      );
    }
    return Math.max(2, Math.round(pointCount * sampleIntervalSec));
  }, [slicedTimestamps, pointCount, sampleIntervalSec]);

  return (
    <div className="space-y-3 select-none">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {slicedSeries.map((s, idx) => {
            const st = statsPerSeries[idx];
            return (
              <div
                key={s.id}
                className="solid-surface-subtle rounded-xl px-3 py-1.5 flex items-center gap-2.5 text-xs"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: s.color }}
                />
                <span className="font-semibold text-[var(--text-primary)]">{s.label}</span>
                <span className="font-bold tabular-nums text-[var(--text-primary)]">
                  {fmt(st.current)}
                </span>
                {st.avg !== null && st.peak !== null && (
                  <span className="text-[11px] text-[var(--text-muted)] tabular-nums hidden sm:inline">
                    avg {fmt(st.avg)} • peak {fmt(st.peak)}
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
                onClick={() => onTimeRangeChange(r)}
                className={`px-2 py-1 rounded-md text-[11px] font-semibold uppercase tracking-wider transition-colors ${
                  timeRange === r
                    ? 'accent-pill'
                    : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {r}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="relative">
        <svg
          viewBox={`0 0 ${svgWidth} ${height}`}
          className="w-full overflow-visible"
          style={{ height }}
          onMouseLeave={() => setHoverIdx((prev) => (prev === null ? prev : null))}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const relX =
              ((e.clientX - rect.left) / Math.max(rect.width, 1)) * svgWidth;
            const clampedPlotX = Math.max(0, Math.min(plotW, relX - padLeft));
            const idx = Math.round(
              (clampedPlotX / plotW) * Math.max(pointCount - 1, 1)
            );
            setHoverIdx((prev) => (prev === idx ? prev : idx));
          }}
        >
          <defs>
            {slicedSeries.map((s) => (
              <linearGradient
                key={s.id}
                id={`chart_grad_${idSuffix}_${autoId}_${s.id}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={s.color} stopOpacity="0.26" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.0" />
              </linearGradient>
            ))}
          </defs>

          {[0, 0.5, 1].map((frac) => {
            const y = padTop + plotH - frac * plotH;
            const val = frac * computedMax;
            const labelText = formatValue
              ? formatValue(val)
              : `${Math.round(val)}${unit}`;
            return (
              <g key={frac}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={svgWidth - padRight}
                  y2={y}
                  stroke="var(--chart-grid)"
                  strokeDasharray={frac === 0 ? undefined : '3 3'}
                  strokeWidth="1"
                />
                <text
                  x={padLeft - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  fill="var(--chart-axis)"
                  fontSize="9.5"
                  fontFamily="ui-monospace, monospace"
                >
                  {labelText}
                </text>
              </g>
            );
          })}

          <text
            x={padLeft}
            y={height - 4}
            textAnchor="start"
            fill="var(--chart-axis)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            -{elapsedSpanSec}s
          </text>
          <text
            x={padLeft + plotW / 2}
            y={height - 4}
            textAnchor="middle"
            fill="var(--chart-axis)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            -{Math.round(elapsedSpanSec / 2)}s
          </text>
          <text
            x={svgWidth - padRight}
            y={height - 4}
            textAnchor="end"
            fill="var(--chart-axis)"
            fontSize="10"
            fontFamily="ui-monospace, monospace"
          >
            Now
          </text>

          {slicedSeries.map((s) => {
            const raw = s.values;
            if (raw.every((v) => v === null)) return null;
            const padded: (number | null)[] =
              raw.length >= 2 ? raw : [raw[0] ?? 0, raw[0] ?? 0];
            const len = padded.length;
            const stepX = plotW / Math.max(len - 1, 1);

            const validCoords: { x: number; y: number }[] = [];
            padded.forEach((v, idx) => {
              if (v === null || !Number.isFinite(v)) return;
              const clamped = Math.min(Math.max(v, 0), computedMax);
              const x = padLeft + idx * stepX;
              const y = padTop + plotH - (clamped / computedMax) * plotH;
              validCoords.push({ x, y });
            });

            if (validCoords.length < 2) return null;
            const lineD = `M ${validCoords
              .map((c) => `${c.x.toFixed(1)},${c.y.toFixed(1)}`)
              .join(' L ')}`;
            const areaD = `${lineD} L ${validCoords[
              validCoords.length - 1
            ].x.toFixed(1)},${(padTop + plotH).toFixed(1)} L ${validCoords[0].x.toFixed(
              1
            )},${(padTop + plotH).toFixed(1)} Z`;

            return (
              <g key={s.id}>
                {s.fill !== false && (
                  <path
                    d={areaD}
                    fill={`url(#chart_grad_${idSuffix}_${autoId}_${s.id})`}
                  />
                )}
                <path
                  d={lineD}
                  fill="none"
                  stroke={s.color}
                  strokeWidth="2.1"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </g>
            );
          })}

          {hoverIdx !== null && (
            <g>
              <line
                x1={padLeft + (hoverIdx / Math.max(pointCount - 1, 1)) * plotW}
                y1={padTop}
                x2={padLeft + (hoverIdx / Math.max(pointCount - 1, 1)) * plotW}
                y2={padTop + plotH}
                stroke="var(--glass-border-strong)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
              {slicedSeries.map((s) => {
                const idx = Math.min(hoverIdx, Math.max(s.values.length - 1, 0));
                const v = s.values[idx];
                if (v === null || v === undefined || !Number.isFinite(v)) return null;
                const cx =
                  padLeft + (idx / Math.max(s.values.length - 1, 1)) * plotW;
                const cy =
                  padTop +
                  plotH -
                  (Math.min(Math.max(v, 0), computedMax) / computedMax) * plotH;
                return (
                  <circle
                    key={s.id}
                    cx={cx}
                    cy={cy}
                    r="3.8"
                    fill={s.color}
                    stroke="var(--solid-card-bg)"
                    strokeWidth="1.6"
                  />
                );
              })}
            </g>
          )}
        </svg>

        {hoverIdx !== null && (
          <div
            data-material-role="floating"
            className="pointer-events-none absolute top-1.5 right-2.5 nexus-floating-surface rounded-xl px-3 py-1.5 text-[11px] flex items-center gap-3"
          >
            {slicedSeries.map((s) => {
              const idx = Math.min(hoverIdx, Math.max(s.values.length - 1, 0));
              const v = s.values[idx] ?? null;
              return (
                <span key={s.id} className="inline-flex items-center gap-1.5 tabular-nums">
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: s.color }}
                  />
                  <span className="text-[var(--text-muted)]">{s.label}:</span>
                  <span className="font-bold text-[var(--text-primary)]">{fmt(v)}</span>
                </span>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};

/**
 * Hardware & System Specification Key-Value Row with Honest Unavailable Fallback
 */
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
              mono ? 'font-mono text-[11.5px]' : 'tabular-nums'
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

export const GlassModal: React.FC<{
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
  maxWidth?: string;
  preventClose?: boolean;
}> = ({
  open,
  title,
  subtitle,
  onClose,
  children,
  maxWidth = 'max-w-lg',
  preventClose = false,
}) => {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const dialogRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    if (!open) return;
    if (dialogRef.current && !dialogRef.current.contains(document.activeElement)) {
      dialogRef.current.focus({ preventScroll: true });
    }
    if (preventClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [open, preventClose]);

  const reduced = isMotionDisabled();
  if (reduced) {
    if (!open) return null;
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 nexus-modal-backdrop"
        onKeyDown={(e) => {
          if (e.key === 'Escape' && !preventClose) {
            e.stopPropagation();
            onCloseRef.current();
          }
        }}
        onClick={() => {
          if (!preventClose) onCloseRef.current();
        }}
      >
        <div
          ref={dialogRef}
          tabIndex={-1}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          data-surface="liquid-glass-modal"
          data-material-role="floating"
          className={`nexus-floating-surface rounded-2xl w-full ${maxWidth} p-6 space-y-4 outline-none`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-4">
            <div>
              <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
              {subtitle && (
                <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
              )}
            </div>
            {!preventClose && (
              <button
                type="button"
                aria-label="Close dialog"
                onClick={() => onCloseRef.current()}
                className="p-1.5 rounded-lg glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {children}
        </div>
      </div>
    );
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 nexus-modal-backdrop"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && !preventClose) {
              e.stopPropagation();
              onCloseRef.current();
            }
          }}
          onClick={() => {
            if (!preventClose) onCloseRef.current();
          }}
        >
          <motion.div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={title}
            data-surface="liquid-glass-modal"
            data-material-role="floating"
            initial={{ opacity: 0, scale: 0.945, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{
              duration: 0.24,
              ease: [0.22, 1, 0.36, 1],
            }}
            className={`nexus-floating-surface rounded-2xl w-full ${maxWidth} p-6 space-y-4 outline-none`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <h3 className="text-lg font-semibold tracking-tight">{title}</h3>
                {subtitle && (
                  <p className="text-xs text-[var(--text-muted)] mt-0.5">{subtitle}</p>
                )}
              </div>
              {!preventClose && (
                <button
                  type="button"
                  aria-label="Close dialog"
                  onClick={() => onCloseRef.current()}
                  className="p-1.5 rounded-lg glass-hover text-[var(--text-muted)] hover:text-[var(--text-primary)] transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};

export const ConfirmDialog: React.FC<{
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  danger = true,
  onConfirm,
  onCancel,
}) => (
  <GlassModal open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
    <p className="text-sm text-[var(--text-secondary)] leading-relaxed">{message}</p>
    <div className="flex items-center justify-end gap-2.5 pt-2">
      <GlassButton variant="ghost" onClick={onCancel}>
        Cancel
      </GlassButton>
      <GlassButton
        variant={danger ? 'danger' : 'primary'}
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
            <h3 className="text-base font-bold">Module Recovered from Display Error</h3>
            <p className="text-xs text-[var(--text-muted)] break-words">
              {this.state.errorMessage}
            </p>
          </div>
          <GlassButton
            variant="primary"
            size="sm"
            onClick={() => this.setState({ hasError: false, errorMessage: '' })}
          >
            <RefreshCw className="w-3.5 h-3.5" /> Reload Module View
          </GlassButton>
        </div>
      );
    }
    return this.props.children;
  }
}
