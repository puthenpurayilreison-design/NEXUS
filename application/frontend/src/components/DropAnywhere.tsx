/**
 * Files or a link let go on a page that has no use for them. The browser would have opened them in place of NEXUS;
 * here NEXUS asks what to do with them. A page that takes files keeps doing it by itself: this one speaks last.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, Clapperboard, Download, type LucideIcon } from 'lucide-react';
import { formatBytes } from '../api/client';
import { NAV_ITEMS } from '../navItems';
import type { ModuleId } from '../types/nexus';
import { handOff } from '../utils/handoff';
import { asLink } from '../utils/links';
import { stepsFor } from '../utils/next';
import { GlassModal, isDialogOpen } from './GlassUI';
import { Swell } from './sea';

interface Choice { id: string; label: string; icon: LucideIcon; module: ModuleId; intent?: string }
type Got = { files: File[]; link?: undefined } | { link: string; files?: undefined };
const LINK: Choice[] = [
  { id: 'media', label: 'Save video or audio', icon: Clapperboard, module: 'media' },
  { id: 'file', label: 'Download the file', icon: Download, module: 'downloads' },
];
const writes = (e: Event) => Boolean((e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]'));

export const DropAnywhere: React.FC<{ onNavigate: (m: ModuleId) => void }> = ({ onNavigate }) => {
  const [over, setOver] = useState(false), [got, setGot] = useState<Got | null>(null);
  const last = useRef<Got | null>(null);
  if (got) last.current = got;

  useEffect(() => {
    let own = false, off = 0;
    const kinds = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []);
    /** Files from outside, or a link that is not being put into a text field. */
    const ours = (e: DragEvent) => !own && (kinds(e).includes('Files') || (kinds(e).includes('text/uri-list') && !writes(e)));
    const hide = () => {
      window.clearTimeout(off);
      setOver(false);
    };
    const move = (e: DragEvent) => {
      if (e.defaultPrevented) return hide(); // the page takes it
      if (own && kinds(e).includes('text/uri-list')) return undefined;
      if (!ours(e)) return undefined;
      e.preventDefault();
      if (isDialogOpen()) return hide();
      setOver(true);
      // The browser says nothing when the hand leaves the window: silence means that it is gone.
      window.clearTimeout(off);
      off = window.setTimeout(() => setOver(false), 400);
      return undefined;
    };
    const drop = (e: DragEvent) => {
      hide();
      if (e.defaultPrevented || !ours(e)) return;
      e.preventDefault();
      if (isDialogOpen()) return;
      const files = Array.from(e.dataTransfer?.files ?? []);
      const link = files.length ? null : asLink((e.dataTransfer?.getData('text/uri-list') ?? '').split('\n')[0]);
      if (files.length) setGot({ files });
      else if (link) setGot({ link });
    };
    /** At each new drag it goes behind the listeners of the page, which came later: first the page, then this. */
    const behind = () => {
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
      window.addEventListener('dragover', move);
      window.addEventListener('drop', drop);
    };
    const start = () => (own = true), end = () => (own = false);
    document.addEventListener('dragenter', behind, true);
    document.addEventListener('dragstart', start, true);
    document.addEventListener('dragend', end, true);
    behind();
    return () => {
      window.clearTimeout(off);
      document.removeEventListener('dragenter', behind, true);
      document.removeEventListener('dragstart', start, true);
      document.removeEventListener('dragend', end, true);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const shown = got ?? last.current, files = shown?.files ?? [];
  const choices: Choice[] = shown?.link ? LINK : stepsFor(files).slice(0, 6);
  const name = shown?.link ? new URL(shown.link).hostname.replace(/^www\./, '') : files.length === 1 ? files[0].name : `${files.length} files`;
  const go = (c: Choice) => {
    if (!got) return;
    handOff({ module: c.module, intent: c.intent, ...(got.link ? { url: got.link } : { files: got.files }) });
    setGot(null);
    onNavigate(c.module);
  };
  return (
    <>
      {createPortal(
        <div className="nx-any" data-over={over} aria-hidden="true" data-testid="drop-anywhere">
          <Swell />
          <p><ArrowDownToLine size={18} /> Let go to choose what to do</p>
        </div>,
        document.body
      )}
      <GlassModal open={got !== null} title="What to do with it?" subtitle={shown?.link ? name : `${name}, ${formatBytes(files.reduce((n, f) => n + f.size, 0))}`} onClose={() => setGot(null)} maxWidth="max-w-md" testId="drop-choices">
        <ul className="nx-any-list">
          {choices.map((c, i) => (
            <li key={c.id}>
              <button type="button" onClick={() => go(c)} data-testid={`drop-${c.id}`} autoFocus={i === 0}>
                <i className="nx-tile" data-tool={c.module}><c.icon /></i>
                <span>{c.label}</span>
                <small>{NAV_ITEMS.find((n) => n.id === c.module)!.label}</small>
              </button>
            </li>
          ))}
        </ul>
      </GlassModal>
    </>
  );
};
