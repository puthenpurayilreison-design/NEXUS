import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Unlock } from 'lucide-react';
import { ModuleId } from '../types/nexus';
import { APPLE_SPRING_SNAPPY } from './GlassUI';

export type NavGroupKey =
  | 'Core & Intelligence'
  | 'Media & Transfers'
  | 'File & Document Studio'
  | 'System & Security'
  | 'Altro'
  // Sentinel group for HOME: keeps the route/id alive (brand button) without
  // rendering a nav entry — HOME is not part of the visible hierarchy.
  | 'Home';

export interface SidebarNavItemSpec {
  id: ModuleId;
  label: string;
  subtitle: string;
  group: NavGroupKey;
  icon: React.FC<{ className?: string }>;
}

interface HoverBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface SidebarNavProps {
  items: readonly SidebarNavItemSpec[];
  /** r37: HOME rendered as the very first nav item (below brand header). */
  homeItem?: SidebarNavItemSpec;
  groups: readonly NavGroupKey[];
  pendingModule: ModuleId;
  sidebarCollapsed: boolean;
  disableMotion: boolean;
  vaultInitialized: boolean;
  vaultUnlocked: boolean;
  vaultStateLabel: string;
  aiGenerating: boolean;
  navPulse: { id: ModuleId; seq: number } | null;
  onPreload: (id: ModuleId) => void;
  onNavigate: (id: ModuleId) => void;
  /** r31 Part A: Altro section open/closed state (persisted app preference). */
  altroOpen: boolean;
  onToggleAltro: () => void;
}

/** White/luminous perimeter edge appears ONLY when primary click is held > 0.5s (500ms). */
const HOLD_EDGE_DELAY_MS = 500;

export const SidebarNav: React.FC<SidebarNavProps> = React.memo(
  ({
    items,
    homeItem,
    groups,
    pendingModule,
    sidebarCollapsed,
    disableMotion,
    vaultInitialized,
    vaultUnlocked,
    vaultStateLabel,
    aiGenerating,
    navPulse,
    onPreload,
    onNavigate,
    altroOpen,
    onToggleAltro,
  }) => {
    const navRef = useRef<HTMLElement | null>(null);
    const hoverBackdropRef = useRef<HTMLDivElement | null>(null);
    const btnRefs = useRef<Partial<Record<ModuleId, HTMLButtonElement | null>>>({});

    const [hoveredId, setHoveredId] = useState<ModuleId | null>(null);
    const [hoverBox, setHoverBox] = useState<HoverBox | null>(null);
    const [hoverAnimateTransform, setHoverAnimateTransform] = useState(false);
    const [isScrolling, setIsScrolling] = useState(false);

    // >0.5s (500ms) continuous click-and-hold edge highlight state
    const [heldEdgeId, setHeldEdgeId] = useState<ModuleId | null>(null);
    const [pointerFocusId, setPointerFocusId] = useState<ModuleId | null>(null);

    const holdTimerRef = useRef<number | null>(null);
    const scrollIdleTimerRef = useRef<number | null>(null);
    const scrollLockedRef = useRef(false);
    const lastPointerPosRef = useRef<{ x: number; y: number } | null>(null);
    const wasHoverVisibleRef = useRef(false);

    const clearHoldState = useCallback(() => {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      setHeldEdgeId((prev) => (prev !== null ? null : prev));
    }, []);

    // Global safety release if pointer is released outside button or window loses focus
    useEffect(() => {
      const onGlobalRelease = () => clearHoldState();
      const onGlobalKeyDown = (e: KeyboardEvent) => {
        if (
          e.key === 'Tab' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowUp' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight'
        ) {
          setPointerFocusId(null);
        }
      };
      window.addEventListener('pointerup', onGlobalRelease);
      window.addEventListener('pointercancel', onGlobalRelease);
      window.addEventListener('blur', onGlobalRelease);
      window.addEventListener('keydown', onGlobalKeyDown, true);
      return () => {
        window.removeEventListener('pointerup', onGlobalRelease);
        window.removeEventListener('pointercancel', onGlobalRelease);
        window.removeEventListener('blur', onGlobalRelease);
        window.removeEventListener('keydown', onGlobalKeyDown, true);
        if (holdTimerRef.current !== null) window.clearTimeout(holdTimerRef.current);
        if (scrollIdleTimerRef.current !== null) {
          window.clearTimeout(scrollIdleTimerRef.current);
        }
      };
    }, [clearHoldState]);

    // Hide hover tracker cleanly while sidebar collapses/expands (254px <-> 76px)
    useEffect(() => {
      setHoveredId(null);
      setHoverBox(null);
      wasHoverVisibleRef.current = false;
      clearHoldState();
    }, [sidebarCollapsed, clearHoldState]);

    // Measure hovered button directly in <nav>'s scroll-content space (offsetParent === navRef.current)
    useLayoutEffect(() => {
      if (!hoveredId || hoveredId === pendingModule || isScrolling) {
        wasHoverVisibleRef.current = false;
        return;
      }
      const el = btnRefs.current[hoveredId];
      if (!el) return;
      setHoverAnimateTransform(wasHoverVisibleRef.current && !disableMotion);
      setHoverBox({
        top: el.offsetTop,
        left: el.offsetLeft,
        width: el.offsetWidth,
        height: el.offsetHeight,
      });
      wasHoverVisibleRef.current = true;
    }, [hoveredId, pendingModule, isScrolling, disableMotion]);

    const handleNavScroll = useCallback(() => {
      clearHoldState();
      scrollLockedRef.current = true;
      wasHoverVisibleRef.current = false;
      // Synchronously zero hover backdrop opacity before next compositor paint
      if (hoverBackdropRef.current) {
        hoverBackdropRef.current.style.transition = 'none';
        hoverBackdropRef.current.style.opacity = '0';
      }
      setIsScrolling(true);
      setHoveredId(null);
      if (scrollIdleTimerRef.current !== null) {
        window.clearTimeout(scrollIdleTimerRef.current);
      }
      scrollIdleTimerRef.current = window.setTimeout(() => {
        scrollIdleTimerRef.current = null;
        setIsScrolling(false);
      }, 110);
    }, [clearHoldState]);

    const handleNavPointerMove = useCallback(
      (e: React.PointerEvent<HTMLElement>) => {
        const prev = lastPointerPosRef.current;
        lastPointerPosRef.current = { x: e.clientX, y: e.clientY };
        if (!scrollLockedRef.current) return;
        const moved =
          prev === null ||
          Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y) >= 2;
        if (moved && !isScrolling) {
          scrollLockedRef.current = false;
          const target = (e.target as HTMLElement | null)?.closest<HTMLButtonElement>(
            'button[data-nav-item="true"]'
          );
          const id = target?.dataset.moduleId as ModuleId | undefined;
          if (id) {
            setHoveredId(id);
          }
        }
      },
      [isScrolling]
    );

    const handleSidebarKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
      if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
      setPointerFocusId(null);
      const buttons = Array.from(
        e.currentTarget.querySelectorAll<HTMLButtonElement>(
          'button[data-nav-item="true"]'
        )
      );
      const idx = buttons.indexOf(document.activeElement as HTMLButtonElement);
      if (idx === -1) return;
      e.preventDefault();
      const nextIdx =
        e.key === 'ArrowDown'
          ? (idx + 1) % buttons.length
          : (idx - 1 + buttons.length) % buttons.length;
      buttons[nextIdx]?.focus();
    };

    const showHoverBackdrop =
      !isScrolling &&
      hoveredId !== null &&
      hoveredId !== pendingModule &&
      hoverBox !== null;

    // r31 Part A: single nav-item renderer shared by regular groups and the
    // expandable ALTRO section (identical markup, hover system and a11y).
    const renderNavItem = (item: SidebarNavItemSpec) => {
                const isVault = item.id === 'vault';
                const isCleaner = item.id === 'cleaner';
                const Icon = isVault && vaultUnlocked ? Unlock : item.icon;
                const active = pendingModule === item.id;
                const isHovered =
                  !isScrolling && !scrollLockedRef.current && hoveredId === item.id;
                const isPulsing = navPulse?.id === item.id;
                const isHeldEdge = heldEdgeId === item.id;
                const itemSubtitle = isVault ? vaultStateLabel : item.subtitle;

                return (
                  <motion.button
                    key={item.id}
                    ref={(el) => {
                      btnRefs.current[item.id] = el;
                    }}
                    type="button"
                    data-nav-item="true"
                    data-module-id={item.id}
                    data-pointer-focus={pointerFocusId === item.id ? 'true' : undefined}
                    data-hold-edge-active={isHeldEdge ? 'true' : undefined}
                    aria-current={active ? 'page' : undefined}
                    data-testid={`nav-${item.id}`}
                    data-nav-alias={item.id === 'images-pdf' ? 'pdf-studio' : undefined}
                    data-vault-state={
                      isVault
                        ? !vaultInitialized
                          ? 'uninitialized'
                          : vaultUnlocked
                            ? 'unlocked'
                            : 'locked'
                        : undefined
                    }
                    whileTap={disableMotion ? undefined : { scale: 0.976 }}
                    animate={
                      !disableMotion && isPulsing
                        ? { scale: [1, 0.972, 1.012, 1] }
                        : undefined
                    }
                    transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                    onPointerDown={(e) => {
                      setPointerFocusId(item.id);
                      if (e.button !== 0) return;
                      clearHoldState();
                      holdTimerRef.current = window.setTimeout(() => {
                        holdTimerRef.current = null;
                        setHeldEdgeId(item.id);
                      }, HOLD_EDGE_DELAY_MS);
                    }}
                    onPointerUp={clearHoldState}
                    onPointerCancel={clearHoldState}
                    onPointerLeave={clearHoldState}
                    onMouseEnter={() => {
                      onPreload(item.id);
                      if (scrollLockedRef.current) return;
                      setHoveredId(item.id);
                    }}
                    onFocus={() => {
                      onPreload(item.id);
                      if (pointerFocusId !== item.id && !scrollLockedRef.current) {
                        setHoveredId(item.id);
                      }
                    }}
                    onBlur={() => {
                      clearHoldState();
                      setPointerFocusId((prev) => (prev === item.id ? null : prev));
                      setHoveredId((prev) => (prev === item.id ? null : prev));
                    }}
                    onClick={(e) => {
                      clearHoldState();
                      if (e.detail > 0) e.currentTarget.blur();
                      onNavigate(item.id);
                    }}
                    title={
                      sidebarCollapsed ? `${item.label} — ${itemSubtitle}` : undefined
                    }
                    className={`group relative z-10 flex items-center ${
                      sidebarCollapsed
                        ? 'w-11 h-8 mx-auto justify-center px-0'
                        : 'w-full gap-2.5 pl-3.5 pr-2.5 py-1.5'
                    } rounded-xl text-xs font-semibold tracking-wide transition-colors duration-150 ${
                      active
                        ? 'text-[var(--text-primary)]'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {/* Intrinsic Zero-Drift Active Pill + Luminous Left Accent Rail */}
                    {active && (
                      <>
                        <motion.span
                          data-sidebar-active-pill="true"
                          initial={disableMotion ? false : { opacity: 0, scale: 0.98 }}
                          animate={{ opacity: 1, scale: 1 }}
                          transition={{
                            duration: disableMotion ? 0 : 0.16,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="liquid-active-pill absolute inset-0 rounded-xl pointer-events-none"
                        />
                        <motion.span
                          initial={disableMotion ? false : { opacity: 0, scaleY: 0.45 }}
                          animate={{ opacity: 1, scaleY: 1 }}
                          transition={{
                            duration: disableMotion ? 0 : 0.18,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          style={{ boxShadow: '0 0 10px var(--nexus-accent)' }}
                          className={`absolute ${
                            sidebarCollapsed
                              ? 'left-1 top-2 bottom-2'
                              : 'left-1.5 top-2 bottom-2'
                          } w-[3px] rounded-full bg-[var(--nexus-accent)] pointer-events-none z-10`}
                        />
                      </>
                    )}

                    {/* >0.5s (500ms) Continuous Click-Hold Crisp White/Luminous Edge (unmounts immediately on release/scroll) */}
                    {isHeldEdge && (
                      <motion.span
                        data-testid={`nav-hold-edge-${item.id}`}
                        data-nav-hold-edge="true"
                        aria-hidden="true"
                        initial={disableMotion ? false : { opacity: 0, scale: 0.992 }}
                        animate={{ opacity: 1, scale: 1 }}
                        transition={{
                          duration: disableMotion ? 0 : 0.13,
                          ease: [0.22, 1, 0.36, 1],
                        }}
                        className="nexus-nav-hold-edge pointer-events-none absolute inset-0 rounded-xl z-20"
                      />
                    )}

                    {/* Contained Radial Click Wave */}
                    {!disableMotion && isPulsing && navPulse && (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 rounded-xl overflow-hidden z-[5]"
                      >
                        <motion.span
                          key={navPulse.seq}
                          initial={{ opacity: 0.38, scale: 0.72 }}
                          animate={{ opacity: 0, scale: 1.28 }}
                          transition={{ duration: 0.36, ease: [0.22, 1, 0.36, 1] }}
                          className="block w-full h-full rounded-xl"
                          style={{
                            background:
                              'radial-gradient(circle at 28% 50%, rgba(var(--nexus-accent-rgb), 0.32) 0%, transparent 72%)',
                          }}
                        />
                      </span>
                    )}

                    <motion.span
                      animate={
                        disableMotion
                          ? undefined
                          : {
                              scale: active ? 1.07 : isHovered ? 1.1 : 1,
                              x: !sidebarCollapsed && isHovered && !active ? 1.5 : 0,
                            }
                      }
                      transition={APPLE_SPRING_SNAPPY}
                      className="relative z-10 w-4 h-4 inline-flex items-center justify-center shrink-0"
                    >
                      <Icon
                        className={`w-4 h-4 transition-colors duration-150 ${
                          active
                            ? 'text-[var(--nexus-accent-ink)]'
                            : isVault && vaultUnlocked
                              ? 'text-[var(--status-success-text)]'
                              : isHovered
                                ? 'text-[var(--text-primary)]'
                                : ''
                        }`}
                      />
                    </motion.span>

                    <AnimatePresence initial={false}>
                      {!sidebarCollapsed && (
                        <motion.span
                          key={`label-${item.id}`}
                          initial={disableMotion ? false : { opacity: 0, x: -6 }}
                          animate={{
                            opacity: 1,
                            x: !disableMotion && isHovered && !active ? 2 : 0,
                          }}
                          exit={disableMotion ? { opacity: 0 } : { opacity: 0, x: -6 }}
                          transition={{
                            duration: disableMotion ? 0 : 0.16,
                            ease: [0.22, 1, 0.36, 1],
                          }}
                          className="relative z-10 truncate flex-1 text-left"
                        >
                          {item.label}
                        </motion.span>
                      )}
                    </AnimatePresence>

                    {!sidebarCollapsed && isCleaner && (
                      <span className="relative z-10 px-1.5 py-0.5 rounded-md text-[9.5px] font-semibold tracking-normal shrink-0 text-[var(--nexus-accent-ink)] bg-[var(--accent-pill-bg)]">
                        X-Ray
                      </span>
                    )}
                    {!sidebarCollapsed && isVault && vaultInitialized && (
                      <span
                        data-testid="sidebar-vault-state-pill"
                        className={`relative z-10 px-1.5 py-0.5 rounded-md text-[10px] font-semibold tracking-normal shrink-0 ${
                          vaultUnlocked
                            ? 'tone-success-badge'
                            : 'text-[var(--text-muted)] bg-[var(--mat-interactive-hover-bg)]'
                        }`}
                      >
                        {vaultUnlocked ? 'Open' : 'Locked'}
                      </span>
                    )}
                    {item.id === 'ai' && aiGenerating && (
                      <span
                        title="AI generation active"
                        className="relative z-10 h-2 w-2 rounded-full bg-[var(--nexus-accent)] animate-pulse shrink-0"
                      />
                    )}
                  </motion.button>
                );
    };

    return (
      <nav
        ref={navRef}
        aria-label="Primary Module Navigation"
        onKeyDown={handleSidebarKeyDown}
        onScroll={handleNavScroll}
        onPointerMove={handleNavPointerMove}
        onMouseLeave={() => {
          setHoveredId(null);
          wasHoverVisibleRef.current = false;
          clearHoldState();
        }}
        className="nexus-sidebar-scroll relative px-2.5 py-1.5 flex-1 overflow-y-auto overflow-x-hidden"
      >
        {/* Scroll-Space Borderless Soft Hover Capsule (0 white border, 0.00px alignment, 0 scroll drift) */}
        <div
          ref={hoverBackdropRef}
          aria-hidden="true"
          data-sidebar-hover-backdrop="true"
          style={{
            transform: hoverBox
              ? `translate3d(${hoverBox.left}px, ${hoverBox.top}px, 0)`
              : 'translate3d(0, 0, 0)',
            width: hoverBox ? `${hoverBox.width}px` : '0px',
            height: hoverBox ? `${hoverBox.height}px` : '0px',
            opacity: showHoverBackdrop && !heldEdgeId ? 1 : 0,
            transition: disableMotion
              ? 'none'
              : hoverAnimateTransform
                ? 'transform 145ms cubic-bezier(0.22, 1, 0.36, 1), width 120ms ease, height 120ms ease, opacity 105ms ease'
                : 'opacity 105ms ease',
          }}
          className="pointer-events-none absolute top-0 left-0 z-0 rounded-xl bg-[var(--mat-interactive-hover-bg)]"
        />

        <div className="space-y-1">
        {/* r37: HOME — absolute first navigation item, above every category.
            Same renderer/markup/hover/active system as every other module. */}
        {homeItem && (
          <>
            {renderNavItem(homeItem)}
            {sidebarCollapsed && (
              <div className="mx-2 my-1 h-px bg-[var(--border-subtle)] transition-opacity duration-200" />
            )}
          </>
        )}
        {groups.map((groupName, gIdx) => {
          const groupItems = items.filter((it) => it.group === groupName);

          // r31 Part A: ALTRO — a real expandable/collapsible navigation
          // section rendered LAST, immediately above the sidebar footer.
          if (groupName === 'Altro') {
            return (
              <div key={groupName} className="space-y-0.5">
                {sidebarCollapsed ? (
                  <div className="mx-2 my-1 h-px bg-[var(--border-subtle)] transition-opacity duration-200" />
                ) : (
                  <motion.div
                    initial={disableMotion ? false : { opacity: 0, x: -4 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: disableMotion ? 0 : 0.18 }}
                    className="px-3 pt-0.5 pb-0.5 text-[9.5px] font-bold uppercase tracking-[0.11em] text-[var(--text-muted)] truncate"
                  >
                    OTHER
                  </motion.div>
                )}

                <button
                  type="button"
                  data-testid="nav-altro-toggle"
                  aria-expanded={altroOpen}
                  aria-controls="nav-altro-items"
                  onClick={onToggleAltro}
                  title={
                    sidebarCollapsed
                      ? `Other — ${groupItems.map((i) => i.label).join(', ')}`
                      : undefined
                  }
                  className={`group relative z-10 flex items-center ${
                    sidebarCollapsed
                      ? 'w-11 h-8 mx-auto justify-center px-0'
                      : 'w-full gap-2.5 pl-3.5 pr-2.5 py-1.5'
                  } rounded-xl text-xs font-semibold tracking-wide transition-colors duration-150 text-[var(--text-secondary)] hover:text-[var(--text-primary)]`}
                >
                  <motion.span
                    animate={
                      disableMotion
                        ? undefined
                        : { rotate: altroOpen ? -180 : 0 }
                    }
                    transition={APPLE_SPRING_SNAPPY}
                    className="relative z-10 w-4 h-4 inline-flex items-center justify-center shrink-0"
                  >
                    <ChevronDown className="w-3.5 h-3.5" />
                  </motion.span>
                  {!sidebarCollapsed && (
                    <span className="relative z-10 truncate flex-1 text-left">
                      OTHER
                    </span>
                  )}
                </button>

                {sidebarCollapsed ? (
                  altroOpen && (
                    <div id="nav-altro-items" className="space-y-0.5">
                      {groupItems.map((item) => renderNavItem(item))}
                    </div>
                  )
                ) : (
                  <AnimatePresence initial={false}>
                    {altroOpen && (
                      <motion.div
                        id="nav-altro-items"
                        initial={disableMotion ? false : { height: 0, opacity: 0 }}
                        animate={{ height: 'auto', opacity: 1 }}
                        exit={disableMotion ? { opacity: 0 } : { height: 0, opacity: 0 }}
                        transition={{ duration: disableMotion ? 0 : 0.18, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        {groupItems.map((item) => renderNavItem(item))}
                      </motion.div>
                    )}
                  </AnimatePresence>
                )}
              </div>
            );
          }

          return (
            /* Note: no `relative` on group wrapper so button.offsetParent === navRef.current (0.00px exact) */
            <div key={groupName} className="space-y-0.5">
              {sidebarCollapsed ? (
                gIdx > 0 && (
                  <div className="mx-2 my-1 h-px bg-[var(--border-subtle)] transition-opacity duration-200" />
                )
              ) : (
                <motion.div
                  initial={disableMotion ? false : { opacity: 0, x: -4 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: disableMotion ? 0 : 0.18 }}
                  className="px-3 pt-0.5 pb-0.5 text-[9.5px] font-bold uppercase tracking-[0.11em] text-[var(--text-muted)] truncate"
                >
                  {groupName}
                </motion.div>
              )}
              {groupItems.map((item) => renderNavItem(item))}
            </div>
          );
        })}
        </div>
      </nav>
    );
  }
);

SidebarNav.displayName = 'SidebarNav';
