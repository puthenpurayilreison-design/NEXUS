import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, Unlock } from 'lucide-react';
import { ModuleId } from '../types/nexus';

export type NavGroupKey =
  | 'Core & Intelligence'
  | 'Media & Transfers'
  | 'File & Document Studio'
  | 'System & Security'
  | 'Altro'
  /** Only for HOME, which stands alone above the groups. */
  | 'Home';

export interface SidebarNavItemSpec {
  id: ModuleId;
  label: string;
  subtitle: string;
  group: NavGroupKey;
  icon: React.FC<{ className?: string }>;
}

interface Props {
  items: readonly SidebarNavItemSpec[];
  groups: readonly NavGroupKey[];
  pendingModule: ModuleId;
  railed: boolean;
  vaultInitialized: boolean;
  vaultUnlocked: boolean;
  aiGenerating: boolean;
  onPreload: (id: ModuleId) => void;
  onNavigate: (id: ModuleId) => void;
  moreOpen: boolean;
  onToggleMore: () => void;
  /** Your own names of the sections (Settings › Sidebar). */
  titles?: Partial<Record<NavGroupKey, string>>;
}

const TITLE: Partial<Record<NavGroupKey, string>> = {
  'Core & Intelligence': 'Essentials',
  'Media & Transfers': 'Media',
  'File & Document Studio': 'Files',
  'System & Security': 'System',
};

/**
 * The pages of the app. One selection that slides from row to row; the colours of
 * the icons are in styles/shell.css, under [data-tool], and the title of each page
 * wears the same one.
 */
export const SidebarNav: React.FC<Props> = React.memo(({ items, groups, pendingModule, railed, vaultInitialized, vaultUnlocked, aiGenerating, onPreload, onNavigate, moreOpen, onToggleMore, titles }) => {
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState<{ top: number; height: number; slide: boolean } | null>(null);

  // Where every row is. Read when the list changes shape, when the browser has just laid it out anyway: reading it
  // at a click made the browser lay out the whole window before anything could be shown.
  const rows = useRef(new Map<string, { top: number; height: number }>());
  const now = useRef(pendingModule);
  now.current = pendingModule;
  /** The list where it is longer than the window: how much of it is seen, how long it is, how far it is rolled, and for which page it was. */
  const roll = useRef<{ room: number; all: number; top: number; of: string }>({ room: 0, all: 0, top: 0, of: '' }), measure = useRef<() => void>(() => undefined);
  const place = useCallback((slide: boolean) => {
    const row = rows.current.get(now.current), r = roll.current;
    setAt((o) => (row ? (o && o.top === row.top && o.height === row.height ? o : { ...row, slide }) : null));
    // The page one is on, opened from elsewhere, was half under the lower edge. Once for each page: then the list is of who rolls it.
    if (!row || r.of === now.current || Math.max(...[...rows.current.values()].map((x) => x.top + x.height)) > r.all) return; // the last: "More tools" is still opening
    const end = row.top + row.height + 30, to = row.top - 8 < r.top ? Math.max(0, row.top - 8) : end > r.top + r.room ? Math.min(end, r.all) - r.room : r.top;
    r.of = now.current;
    if (to === r.top) return;
    // At once and written down at once: the browser tells of it only at the next picture, and of two ways one after the other it can forget the second.
    r.top = to;
    list.current?.parentElement?.scrollTo({ top: to, behavior: 'instant' });
  }, []);
  useLayoutEffect(() => {
    if (rows.current.size) place(true);
  }, [pendingModule, place]);
  useLayoutEffect(() => {
    const el = list.current;
    if (!el) return undefined;
    const read = () => {
      rows.current.clear();
      // A row of "More tools" while that part is closed has no height: no selection then.
      for (const r of el.querySelectorAll<HTMLElement>('[data-module-id]')) if (r.offsetHeight && !r.closest('[inert]')) rows.current.set(r.dataset.moduleId!, { top: r.offsetTop, height: r.offsetHeight });
      const nav = el.parentElement!;
      roll.current.room = nav.clientHeight;
      roll.current.all = nav.scrollHeight;
      place(false);
    };
    measure.current = read;
    const ro = new ResizeObserver(read);
    ro.observe(el);
    ro.observe(el.parentElement!);
    return () => ro.disconnect();
  }, [place, items, groups, moreOpen]);

  // Read ahead only where the hand stops: passing over the list used to load every page of it, and the pointer stumbled.
  const rest = useRef(0);
  const rests = (id: ModuleId) => { window.clearTimeout(rest.current); rest.current = window.setTimeout(() => onPreload(id), 110); };
  useEffect(() => () => window.clearTimeout(rest.current), []);
  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const rows = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('button')).filter((b) => !b.closest('[inert]'));
    const i = rows.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    e.preventDefault();
    rows[(i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length]?.focus();
  };

  const row = (item: SidebarNavItemSpec) => {
    const vault = item.id === 'vault';
    const Icon = vault && vaultUnlocked ? Unlock : item.icon;
    return (
      <button
        key={item.id}
        type="button"
        className="nx-nav-row"
        data-nav-item="true"
        data-module-id={item.id}
        data-tool={item.id}
        data-testid={`nav-${item.id}`}
        data-nav-alias={item.id === 'images-pdf' ? 'pdf-studio' : undefined}
        data-vault-state={vault ? (!vaultInitialized ? 'uninitialized' : vaultUnlocked ? 'unlocked' : 'locked') : undefined}
        aria-current={pendingModule === item.id ? 'page' : undefined}
        aria-label={railed ? item.label : undefined}
        title={railed ? item.label : undefined}
        onPointerEnter={() => rests(item.id)}
        onPointerLeave={() => window.clearTimeout(rest.current)}
        onFocus={() => onPreload(item.id)}
        onClick={(e) => {
          if (e.detail > 0) e.currentTarget.blur();
          onNavigate(item.id);
        }}
      >
        <i className="nx-tile"><Icon /></i>
        <span>{item.label}</span>
        {vault && vaultInitialized && <small data-testid="sidebar-vault-state-pill" data-on={vaultUnlocked}>{vaultUnlocked ? 'Open' : 'Locked'}</small>}
        {item.id === 'ai' && aiGenerating && <em title="Writing an answer" />}
      </button>
    );
  };

  return (
    <nav aria-label="Pages" className="nexus-sidebar-scroll nx-nav" onKeyDown={onKeyDown} onScroll={(e) => { roll.current.top = e.currentTarget.scrollTop; }}>
      <div ref={list}>
        {at && <div aria-hidden="true" className="nx-nav-pill" data-sidebar-active-pill="true" data-slide={at.slide || undefined} style={{ height: at.height, transform: `translateY(${at.top}px)` }} />}
        {items.filter((x) => x.group === 'Home').map(row)}
        {groups.map((g) => {
          const rows = items.filter((x) => x.group === g);
          if (g !== 'Altro') {
            return (
              <React.Fragment key={g}>
                <h3 className="nx-nav-title"><span>{titles?.[g] ?? TITLE[g] ?? g}</span></h3>
                {rows.map(row)}
              </React.Fragment>
            );
          }
          return (
            <React.Fragment key={g}>
              <button type="button" className="nx-nav-title nx-nav-more" data-testid="nav-altro-toggle" data-here={(!moreOpen && rows.some((x) => x.id === pendingModule)) || undefined} aria-expanded={moreOpen} aria-controls="nav-altro-items" aria-label="More tools" title={railed ? 'More tools' : undefined} onClick={onToggleMore}>
                <span>{titles?.Altro ?? 'More tools'}</span> <ChevronDown />
              </button>
              <div id="nav-altro-items" className="nx-nav-fold" data-open={moreOpen} inert={!moreOpen} onTransitionEnd={(e) => { if (e.target === e.currentTarget && moreOpen && rows.some((x) => x.id === pendingModule)) { roll.current.of = ''; measure.current(); } }}><div>{rows.map(row)}</div></div>
            </React.Fragment>
          );
        })}
      </div>
    </nav>
  );
});

SidebarNav.displayName = 'SidebarNav';
