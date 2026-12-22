import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, File, Globe, Link2, Search } from 'lucide-react';
import type { GlobalSearchHit, ModuleId } from '../types/nexus';
import { nexusRpc } from '../api/client';
import { handOff } from '../utils/handoff';
import { GlassModal } from './GlassUI';
import type { SidebarNavItemSpec } from './SidebarNav';

interface Entry {
  key: string;
  title: string;
  subtitle: string;
  group: string;
  icon: React.ReactNode;
  run: () => void;
}

const asUrl = (text: string): string | null => {
  const t = text.trim();
  if (!/^https?:\/\/\S+\.\S+/i.test(t)) return null;
  try {
    return new URL(t).toString();
  } catch {
    return null;
  }
};

const KIND_LABEL: Record<string, string> = {
  ai_conversation: 'AI chats',
  Download: 'Downloads',
  Media: 'Media library',
  Conversion: 'Conversions',
  Mailbox: 'Temp Mail',
  'QR Code': 'QR codes',
  'Vault Record': 'Vault',
  Document: 'Documents',
  Countdown: 'NX COUNT',
};

/**
 * Ctrl+K. Everything is reachable without the mouse: arrows move, Enter opens.
 * Before typing it lists the pages, instead of saying that nothing was found.
 */
export const Spotlight: React.FC<{
  open: boolean;
  onClose: () => void;
  pages: readonly SidebarNavItemSpec[];
  onOpenPage: (id: ModuleId) => void;
  onOpenHit: (hit: GlobalSearchHit) => void;
  onOpenLink: (url: string, module: 'media' | 'downloads') => void;
}> = ({ open, onClose, pages, onOpenPage, onOpenHit, onOpenLink }) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<GlobalSearchHit[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open) {
      setQuery('');
      setHits([]);
      setAt(0);
    }
  }, [open]);

  useEffect(() => {
    if (!open || !query.trim()) {
      setHits([]);
      return undefined;
    }
    let stale = false;
    const wait = window.setTimeout(() => {
      nexusRpc<GlobalSearchHit[]>('global_search', { query })
        .then((r) => {
          if (!stale) setHits(r);
        })
        .catch(() => undefined);
    }, 90);
    return () => {
      stale = true;
      window.clearTimeout(wait);
    };
  }, [open, query]);

  const entries = useMemo<Entry[]>(() => {
    const q = query.trim().toLowerCase();
    const out: Entry[] = [];
    const url = asUrl(query);
    const done = (fn: () => void) => () => {
      fn();
      onClose();
    };
    if (url) {
      out.push({
        key: 'link-media',
        title: 'Save the video or audio',
        subtitle: url,
        group: 'This link',
        icon: <Globe className="w-4 h-4" />,
        run: done(() => onOpenLink(url, 'media')),
      });
      out.push({
        key: 'link-file',
        title: 'Download the file',
        subtitle: url,
        group: 'This link',
        icon: <Link2 className="w-4 h-4" />,
        run: done(() => onOpenLink(url, 'downloads')),
      });
    }
    if (q && 'humanize text'.includes(q)) out.push({key:'humanize',title:'Humanize text',subtitle:'Edit with your local model',group:'Actions',icon:<File/>,run:done(()=>{handOff({module:'ai',intent:'humanize'});onOpenPage('ai');})});
    // Titles first: "pdf" must bring PDF Studio before pages that mention PDF.
    const score = (p: SidebarNavItemSpec) => {
      const l = p.label.toLowerCase();
      if (!q) return 1;
      if (l.startsWith(q)) return 4;
      if (l.split(' ').some((w) => w.startsWith(q))) return 3;
      if (l.includes(q)) return 2;
      return hits.some((h) => h.kind === 'Navigation' && h.module === p.id) ? 1 : 0;
    };
    pages
      .map((p) => ({ p, s: score(p) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => (q ? b.s - a.s : 0))
      .forEach(({ p }) => {
        const Icon = p.icon;
        out.push({
          key: `page-${p.id}`,
          title: p.label,
          subtitle: hits.find((h) => h.kind === 'Navigation' && h.module === p.id)?.subtitle ?? p.subtitle,
          group: 'Pages',
          icon: <Icon className="w-4 h-4" />,
          run: done(() => onOpenPage(p.id)),
        });
      });
    hits
      .filter((h) => h.kind !== 'Navigation')
      .forEach((h) => {
        const page = pages.find((p) => p.id === h.module);
        const Icon = page?.icon;
        out.push({
          key: h.id,
          title: h.title,
          subtitle: h.subtitle,
          group: KIND_LABEL[h.kind] ?? h.kind,
          icon: Icon ? <Icon className="w-4 h-4" /> : <File className="w-4 h-4" />,
          run: done(() => onOpenHit(h)),
        });
      });
    return out;
  }, [query, hits, pages, onClose, onOpenPage, onOpenHit, onOpenLink]);

  const current = Math.min(at, Math.max(0, entries.length - 1));

  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [current, entries]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') setAt(entries.length ? (current + 1) % entries.length : 0);
    else if (e.key === 'ArrowUp') setAt(entries.length ? (current - 1 + entries.length) % entries.length : 0);
    else if (e.key === 'Enter') entries[current]?.run();
    else return;
    e.preventDefault();
  };

  return (
    <GlassModal open={open} title="Search NEXUS" unsaved={false} onClose={onClose}>
      <div className="space-y-3">
        <label className="nx-field">
          <Search className="w-4 h-4 text-[var(--nexus-accent-ink)] shrink-0" />
          <input
            data-testid="global-search-input"
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="spotlight-list"
            aria-activedescendant={entries[current] ? `spot-${current}` : undefined}
            aria-label="Search pages, files and chats, or paste a link"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
            placeholder="Search pages, files and chats, or paste a link"
          />
        </label>
        <div ref={list} id="spotlight-list" role="listbox" aria-label="Results" className="nx-spot-list">
          {entries.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-8 text-center">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            entries.map((e, i) => (
              <React.Fragment key={e.key}>
                {(i === 0 || entries[i - 1].group !== e.group) && <div className="nx-spot-group">{e.group}</div>}
                <button
                  type="button"
                  id={`spot-${i}`}
                  role="option"
                  aria-selected={i === current}
                  tabIndex={-1}
                  data-testid={`spotlight-${e.key}`}
                  className="nx-spot-row"
                  onPointerMove={() => setAt(i)}
                  onClick={e.run}
                >
                  <span className="nx-spot-icon">{e.icon}</span>
                  <span className="min-w-0 flex-1">
                    <span className="nx-act-title">{e.title}</span>
                    <span className="nx-act-sub">{e.subtitle}</span>
                  </span>
                  <CornerDownLeft className="nx-spot-enter w-3.5 h-3.5" />
                </button>
              </React.Fragment>
            ))
          )}
        </div>
      </div>
    </GlassModal>
  );
};
