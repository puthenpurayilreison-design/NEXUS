import React, { startTransition, useEffect, useMemo, useRef, useState } from 'react';
import { Calculator, CornerDownLeft, File, Globe, Hourglass, KeyRound, Link2, Lock, Moon, Orbit, QrCode, Ruler, Search, Sparkles, Trash2, Keyboard } from 'lucide-react';
import type { GlobalSearchHit, ModuleId } from '../types/nexus';
import { copyTextToClipboard, nexusRpc } from '../api/client';
import { handOff } from '../utils/handoff';
import { fits, lately, measure, said, sum } from '../utils/ask';
import { deedsFor } from '../utils/deeds';
import { quick } from '../modules/count/quick';
import { COUNTS_CHANGED, dayText, emptyPlan, type Count } from '../modules/count/model';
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
  onTheme: () => void;
  onAbout: () => void;
  onKeys: () => void;
  onSecret: (text: string, label: string) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ open, onClose, pages, onOpenPage, onOpenHit, onOpenLink, onTheme, onAbout, onKeys, onSecret, notify }) => {
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<GlobalSearchHit[]>([]);
  const [at, setAt] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  /** First the lines that are seen, so that the window opens at once; the ones below a moment later. */
  const [whole, setWhole] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    setQuery('');
    setHits([]);
    setAt(0);
    setWhole(false);
    const t = window.setTimeout(() => startTransition(() => setWhole(true)), 240);
    return () => window.clearTimeout(t);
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
    const copy = (text: string) => done(() => void copyTextToClipboard(text).then((ok) => notify(ok ? `${text} copied.` : 'It could not be copied.', ok ? 'success' : 'error')));
    const total = sum(query), other = measure(query), plan = url ? null : quick(query);
    if (total !== null) out.push({ key: 'sum', title: said(total), subtitle: `${query.trim()}. Enter copies it`, group: 'Answer', icon: <Calculator className="w-4 h-4" />, run: copy(String(total)) });
    if (other) out.push({ key: 'measure', title: `${said(other.value)} ${other.unit}`, subtitle: `${query.trim()}. Enter copies it`, group: 'Answer', icon: <Ruler className="w-4 h-4" />, run: copy(`${said(other.value)} ${other.unit}`) });
    if (plan) {
      const days = Math.round((new Date(`${plan.date}T12:00`).getTime() - new Date().setHours(12, 0, 0, 0)) / 86_400_000);
      out.push({
        key: 'count-new', title: `Count down to ${plan.title}`, subtitle: `${dayText({ target_date: plan.date, time: plan.time, zone: null }, true)}, ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : days < 0 ? 'already over' : `${days} days to go`}`, group: 'Answer', icon: <Hourglass className="w-4 h-4" />,
        run: done(() => void nexusRpc<Count>('count_save', { id: null, plan: { ...emptyPlan(plan.category), ...plan } }).then((c) => {
          window.dispatchEvent(new Event(COUNTS_CHANGED));
          handOff({ module: 'count', intent: `show:${c.id}` });
          onOpenPage('count');
        }, (e: unknown) => notify(e instanceof Error ? e.message : 'It could not be saved.', 'error'))),
      });
    }
    /** Things to do, found by any of their words, in English and in Italian. */
    const act = (key: string, title: string, subtitle: string, words: string, icon: React.ReactNode, run: () => void) => {
      const all = `${title.toLowerCase()} ${words}`.split(' ');
      if (q.length > 1 && q.split(/\s+/).every((w) => all.some((x) => x.startsWith(w)))) out.push({ key, title, subtitle, group: 'Do it now', icon, run: done(run) });
    };
    act('password', 'New strong password', 'Made here, copied, and gone from the clipboard after a while', 'crea genera nuova generate make sicura', <KeyRound className="w-4 h-4" />, () => void nexusRpc<{ password: string }>('vault_generate_password', { length: 20, lowercase: true, uppercase: true, digits: true, symbols: true, exclude_ambiguous: true }).then((r) => onSecret(r.password, 'Password'), () => notify('No password could be made.', 'error')));
    act('lock', 'Lock Private Vault', 'Closes it at once', 'blocca chiudi cassaforte close', <Lock className="w-4 h-4" />, () => void nexusRpc('vault_lock').then(() => notify('Private Vault is locked.', 'success'), () => notify('Private Vault could not be locked.', 'error')));
    act('theme', 'Light or dark', 'Changes the look of the whole app', 'theme mode tema scuro chiaro modalità notte night switch', <Moon className="w-4 h-4" />, onTheme);
    act('clean', 'Free up space', 'System Cleaner looks for what can go', 'clean pulisci libera spazio cache pulizia', <Trash2 className="w-4 h-4" />, () => onOpenPage('cleaner'));
    act('humanize', 'Humanize text', 'Edit with your local model', 'umanizza riscrivi rewrite testo', <Sparkles className="w-4 h-4" />, () => { handOff({ module: 'ai', intent: 'humanize' }); onOpenPage('ai'); });
    act('keys', 'Keyboard shortcuts', 'Every key that does something', 'shortcuts tasti scorciatoie tastiera keys help aiuto', <Keyboard className="w-4 h-4" />, onKeys);
    act('about', 'About NEXUS', 'The credits, in space', 'credits crediti versione version chi', <Orbit className="w-4 h-4" />, onAbout);
    // Titles first: "pdf" must bring PDF Studio before pages that mention PDF.
    const score = (p: SidebarNavItemSpec) => {
      const l = p.label.toLowerCase();
      const fit = fits(q, l, p.id);
      return fit || (hits.some((h) => h.kind === 'Navigation' && h.module === p.id) ? 1 : 0);
    };
    const last = q ? [] : lately();
    // "firmare un pdf" is a thing to do, "pdf" is a place: then the place comes first.
    const place = Boolean(q) && pages.some((p) => score(p) >= 4);
    const deeds = () => deedsFor(q).forEach((x) => {
      const Icon = pages.find((p) => p.id === x.module)?.icon ?? Sparkles;
      out.push({ key: `deed-${x.id}`, title: x.title, subtitle: x.note, group: 'Do it now', icon: <Icon className="w-4 h-4" />, run: done(() => { handOff({ module: x.module, intent: x.intent }); onOpenPage(x.module); }) });
    });
    if (!place) deeds();
    [...last.flatMap((id) => pages.filter((p) => p.id === id)), ...pages.filter((p) => !last.includes(p.id))]
      .map((p) => ({ p, s: score(p) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => (q ? b.s - a.s : 0))
      .forEach(({ p }) => {
        const Icon = p.icon;
        out.push({
          key: `page-${p.id}`,
          title: p.label,
          subtitle: hits.find((h) => h.kind === 'Navigation' && h.module === p.id)?.subtitle ?? p.subtitle,
          group: last.includes(p.id) ? 'Lately' : 'Pages',
          icon: <Icon className="w-4 h-4" />,
          run: done(() => onOpenPage(p.id)),
        });
      });
    if (place) deeds();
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
    const plain = query.trim();
    if (plain.length > 2 && total === null && !other) out.push({ key: 'qr', title: 'Make a QR code of it', subtitle: plain, group: 'With this text', icon: <QrCode className="w-4 h-4" />, run: done(() => { handOff({ module: 'qr', text: plain }); onOpenPage('qr'); }) });
    return out;
  }, [query, hits, pages, onClose, onOpenPage, onOpenHit, onOpenLink, onTheme, onAbout, onKeys, onSecret, notify]);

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
            aria-label="Search, or write what you need"
            autoFocus
            spellCheck={false}
            autoComplete="off"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setAt(0);
            }}
            onKeyDown={onKey}
            placeholder="Search, paste a link, or write: 20% of 50"
          />
        </label>
        <div ref={list} id="spotlight-list" role="listbox" aria-label="Results" className="nx-spot-list">
          {entries.length === 0 ? (
            <p className="text-sm text-[var(--text-muted)] py-8 text-center">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            entries.slice(0, whole || current > 7 ? undefined : 9).map((e, i) => (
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
