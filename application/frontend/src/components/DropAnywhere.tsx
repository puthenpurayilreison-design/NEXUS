/**
 * "What to do with it?" for everything that arrives and belongs to no page: files, a link or words let go or pasted anywhere,
 * files and folders sent from Explorer, what was copied in another program. A page that takes them keeps doing it by itself:
 * this one speaks last.
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownToLine, Bot, Bug, Clapperboard, Download, FolderTree, GraduationCap, Hourglass, LockKeyhole, Minimize2, PencilLine, QrCode, ScanSearch, Send, Smartphone, Sparkles, type LucideIcon } from 'lucide-react';
import { formatBytes } from '../api/client';
import { NAV_ITEMS } from '../navItems';
import { quick } from '../modules/count/quick';
import type { ModuleId } from '../types/nexus';
import { asFiles, opened, type Thing } from '../utils/given';
import { handOff } from '../utils/handoff';
import { asLink } from '../utils/links';
import { stepsFor } from '../utils/next';
import { offer, onOffer, type Got } from '../utils/offer';
import { detectMediaPlatform } from '../utils/platformDetect';
import { GlassModal, isDialogOpen } from './GlassUI';
import { Busy, Swell } from './sea';

interface Choice { id: string; label: string; icon: LucideIcon; module: ModuleId; intent?: string }
type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
const VIDEO: Choice = { id: 'media', label: 'Save video or audio', icon: Clapperboard, module: 'media' }, FILE: Choice = { id: 'file', label: 'Download the file', icon: Download, module: 'downloads' };
const forLink = (link: string): Choice[] => {
  const isFile = /\.(zip|7z|rar|exe|msi|iso|pdf|docx?|xlsx?|pptx?|apk|dmg|gz|tar|jpe?g|png)(\?|#|$)/i.test(link) && !detectMediaPlatform(link);
  return [...(isFile ? [FILE, VIDEO] : [VIDEO, FILE]), { id: 'pages', label: 'All the files of the page', icon: FolderTree, module: 'downloads', intent: 'page' }, { id: 'inside', label: 'Read what is in it', icon: ScanSearch, module: 'security', intent: 'take' }, { id: 'code', label: 'Make a QR code', icon: QrCode, module: 'qr' }];
};
const forText = (text: string): Choice[] => [
  { id: 'ask', label: 'Ask NEXUS AI about it', icon: Bot, module: 'ai' },
  { id: 'humanize', label: 'Rewrite it', icon: Sparkles, module: 'ai', intent: 'humanize' },
  ...(text.length > 300 ? [{ id: 'check', label: 'See if an AI wrote it', icon: ScanSearch, module: 'security' as ModuleId, intent: 'check' }] : []),
  ...(text.length > 400 ? [{ id: 'study', label: 'Make questions to study', icon: GraduationCap, module: 'ai' as ModuleId, intent: 'study' }] : []),
  ...(text.length < 200 && quick(text) ? [{ id: 'count', label: 'Count down to it', icon: Hourglass, module: 'count' as ModuleId, intent: 'new' }] : []),
  ...(text.length < 1200 ? [{ id: 'code', label: 'Make a QR code', icon: QrCode, module: 'qr' as ModuleId }] : []),
];
/** One folder can also be put in order; several, or a folder with files, are packed and sent. */
const forFolders = (things: Thing[]): Choice[] => [
  { id: 'zip', label: 'Pack into a ZIP', icon: Minimize2, module: 'compressor', intent: 'zip' },
  { id: 'virus', label: 'Check for viruses', icon: Bug, module: 'virus' },
  { id: 'lock', label: 'Lock with a password', icon: LockKeyhole, module: 'security', intent: 'lock' },
  ...(things.length === 1 ? [{ id: 'tidy', label: 'Put its files in order', icon: FolderTree, module: 'cleaner' as ModuleId, intent: 'tidy' }, { id: 'rename', label: 'Rename its files', icon: PencilLine, module: 'cleaner' as ModuleId, intent: 'rename' }, { id: 'xray', label: 'See where the space goes', icon: ScanSearch, module: 'cleaner' as ModuleId, intent: 'xray' }] : []),
  { id: 'share', label: 'Send with a link', icon: Send, module: 'transfers' },
  { id: 'near', label: 'To a phone nearby', icon: Smartphone, module: 'transfers', intent: 'nearby' },
];
const writes = (e: Event) => Boolean((e.target as Element | null)?.closest?.('input, textarea, [contenteditable="true"]'));
const choicesOf = (g: Got): Choice[] => ('link' in g ? forLink(g.link) : 'text' in g ? forText(g.text) : 'things' in g ? (g.things.some((t) => t.folder) ? forFolders(g.things) : stepsFor(g.things).slice(0, 7)) : stepsFor(g.files).slice(0, 7));
const many = (n: number) => `${n.toLocaleString('en-GB')} ${n === 1 ? 'file' : 'files'}`;
function nameOf(g: Got): string {
  if ('link' in g) return new URL(g.link).hostname.replace(/^www\./, '');
  if ('text' in g) return g.text.replace(/\s+/g, ' ').trim().slice(0, 90);
  const list: { name: string; size: number }[] = 'things' in g ? g.things : g.files, size = formatBytes(list.reduce((n, f) => n + f.size, 0));
  if ('things' in g && g.things.some((t) => t.folder)) {
    const n = g.things.reduce((x, t) => x + t.files, 0), more = g.things.some((t) => t.more);
    return `${list.length === 1 ? list[0].name : `${list.length} things`}, ${more ? 'more than ' : ''}${many(n)}, ${size}`;
  }
  return `${list.length === 1 ? list[0].name : many(list.length)}, ${size}`;
}

export const DropAnywhere: React.FC<{ onNavigate: (m: ModuleId) => void; notify: Notify }> = ({ onNavigate, notify }) => {
  const [over, setOver] = useState(false), [got, setGot] = useState<Got | null>(null), [busy, setBusy] = useState<string | null>(null);
  const last = useRef<Got | null>(null);
  if (got) last.current = got;

  useEffect(() => onOffer((g) => setGot(g)), []);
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
      if (files.length) offer({ files });
      else if (link) offer({ link });
    };
    const paste = (e: ClipboardEvent) => {
      if (writes(e) || isDialogOpen()) return;
      // What is pasted can be read only now; whether the page took it is known a moment later.
      const files = Array.from(e.clipboardData?.files ?? []).map((f) => (f.name === 'image.png' ? new File([f], 'Copied picture.png', { type: f.type }) : f)), text = (e.clipboardData?.getData('text/plain') ?? '').trim();
      window.setTimeout(() => {
        if (e.defaultPrevented) return;
        const link = asLink(text);
        if (files.length) offer({ files });
        else if (link && !/\s/.test(text)) offer({ link });
        else if (text.length > 2) offer({ text });
      });
    };
    // The pages listen on the document, this one on the window around it: an event reaches them first, always.
    const start = () => (own = true), end = () => (own = false);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    window.addEventListener('paste', paste);
    document.addEventListener('dragstart', start, true);
    document.addEventListener('dragend', end, true);
    document.addEventListener('pointerdown', end, true); // a dragged thing that is taken off the page never says that it ended
    return () => {
      window.clearTimeout(off);
      document.removeEventListener('dragstart', start, true);
      document.removeEventListener('dragend', end, true);
      document.removeEventListener('pointerdown', end, true);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
      window.removeEventListener('paste', paste);
    };
  }, []);

  const shown = got ?? last.current;
  const go = async (c: Choice) => {
    if (!got || busy) return;
    try {
      if ('link' in got) handOff(c.module === 'qr' ? { module: 'qr', text: got.link } : { module: c.module, intent: c.intent, url: got.link });
      else if ('text' in got) handOff({ module: c.module, intent: c.intent, text: got.text });
      else if ('files' in got) handOff({ module: c.module, intent: c.intent, files: got.files });
      else if (c.module === 'virus') handOff({ module: 'virus', text: got.things.map((t) => t.path).join('\n') });
      else if (c.module === 'cleaner') handOff({ module: 'cleaner', intent: c.intent, text: got.things[0].path });
      else {
        setBusy(c.id);
        const { files, more } = await opened(got.things);
        if (!files.length) throw new Error('There is no file in it.');
        if (more) throw new Error('These are more than 20,000 files. Take a smaller folder.');
        if (c.module === 'transfers' && files.length === 1 && !files[0].name.includes('/')) handOff({ module: 'transfers', intent: c.intent, transfer: { path: files[0].path, name: files[0].name, size: files[0].size ?? null } });
        else handOff({ module: c.module, intent: c.intent, files: await asFiles(files, c.module, c.intent) });
      }
      setGot(null);
      onNavigate(c.module);
    } catch (e) {
      notify(e instanceof Error ? e.message : 'It could not be passed on.', 'error');
    } finally {
      setBusy(null);
    }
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
      <GlassModal open={got !== null} title="What to do with it?" subtitle={shown ? nameOf(shown) : ''} onClose={() => setGot(null)} maxWidth="max-w-md" testId="drop-choices">
        <ul className="nx-any-list">
          {(shown ? choicesOf(shown) : []).map((c, i) => (
            <li key={c.id}>
              <button type="button" onClick={() => void go(c)} disabled={busy !== null} data-testid={`drop-${c.id}`} autoFocus={i === 0}>
                <i className="nx-tile" data-tool={c.module}>{busy === c.id ? <Busy size={18} /> : <c.icon />}</i>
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
