/** Download Manager: every file one web page leads to, to choose from. What is ticked and in sight is what is downloaded. */
import React, { useEffect, useMemo, useState } from 'react';
import { AppWindow, FileText, Film, Image as ImageIcon, Music, Package } from 'lucide-react';
import { GlassButton } from '../../components/GlassUI';
import { SwitchRow } from '../../components/Rows';
import { LANG } from '../../utils/lang';
import { hostOf } from '../media/model';

export interface PageFile { url: string; name: string; text: string; kind: string }
export interface Found { url: string; title: string | null; stopped: string | null; files: PageFile[] }
const ICON: Record<string, React.FC<{ size?: number }>> = { Video: Film, Audio: Music, Images: ImageIcon, Documents: FileText, Software: AppWindow };
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const n = (v: number) => v.toLocaleString(LANG);

export const PageFiles: React.FC<{ found: Found; busy: [number, number] | null; onBack: () => void; onGet: (files: PageFile[], folder: string | null) => void }> = ({ found, busy, onBack, onGet }) => {
  const kinds = useMemo(() => { const m = new Map<string, number>(); found.files.forEach((f) => m.set(f.kind, (m.get(f.kind) ?? 0) + 1)); return [...m].sort((a, b) => b[1] - a[1]); }, [found]);
  // A page full of pictures around two documents is there for the documents.
  const [kind, setKind] = useState(''), [word, setWord] = useState(''), [off, setOff] = useState<Set<string>>(new Set()), [own, setOwn] = useState(true), [folder, setFolder] = useState('');
  useEffect(() => { setKind(''); setWord(''); setOff(new Set()); setFolder((found.title ?? hostOf(found.url)).slice(0, 60)); setOwn(found.files.length > 3); }, [found]);
  const host = hostOf(found.url), shown = useMemo(() => { const w = plain(word.trim()); return found.files.filter((f) => (!kind || f.kind === kind) && (!w || plain(`${f.name} ${f.text}`).includes(w))); }, [found, kind, word]);
  const chosen = shown.filter((f) => !off.has(f.url)), all = chosen.length === shown.length;
  const flip = (urls: string[], on: boolean) => setOff((o) => { const s = new Set(o); urls.forEach((u) => (on ? s.delete(u) : s.add(u))); return s; });
  if (!found.files.length) return <div className="dl-page"><p role="alert">{found.stopped ?? 'This page leads to no files. Some pages only show them after you sign in, or build themselves while you look: then copy the link of the file itself.'}</p><footer><GlassButton onClick={onBack}>Back</GlassButton></footer></div>;
  return (
    <div className="dl-page" data-testid="dl-page">
      {found.stopped && <p role="status">{found.stopped}</p>}
      <div className="dl-page-top">
        <div role="radiogroup" aria-label="Kind">{[['', found.files.length] as [string, number], ...(kinds.length > 1 ? kinds : [])].map(([k, c]) => <button key={k} type="button" role="radio" aria-checked={kind === k} data-testid={`dl-kind-${k || 'all'}`} onClick={() => setKind(k)}>{k || 'All'} <b>{n(c)}</b></button>)}</div>
        <input type="search" placeholder="Find by name" aria-label="Find by name" value={word} onChange={(e) => setWord(e.target.value)} data-testid="dl-page-word" />
      </div>
      <label className="dl-page-all"><input type="checkbox" checked={all && shown.length > 0} ref={(e) => { if (e) e.indeterminate = !all && chosen.length > 0; }} onChange={() => flip(shown.map((f) => f.url), !all)} data-testid="dl-page-all" /> {chosen.length === shown.length ? `All ${n(shown.length)} chosen` : `${n(chosen.length)} of ${n(shown.length)} chosen`}</label>
      <ul data-testid="dl-page-list">
        {shown.map((f) => { const Icon = ICON[f.kind] ?? Package, from = hostOf(f.url); return (
          <li key={f.url}><label title={f.url}><input type="checkbox" checked={!off.has(f.url)} onChange={(e) => flip([f.url], e.target.checked)} /><Icon size={17} /><span><strong>{f.name || f.url}</strong>{(f.text && f.text !== f.name || from !== host) && <small>{[f.text !== f.name && f.text, from !== host && from].filter(Boolean).join(', ')}</small>}</span></label></li>
        ); })}
        {!shown.length && <li className="dl-page-none">No file with this name.</li>}
      </ul>
      <SwitchRow title="Into a folder of their own" on={own} onChange={setOwn} testId="dl-page-own" />
      {own && <label className="dl-form dl-page-folder"><input type="text" aria-label="Name of the folder" value={folder} maxLength={80} onChange={(e) => setFolder(e.target.value)} data-testid="dl-page-folder" /></label>}
      <footer><GlassButton variant="ghost" disabled={busy !== null} onClick={onBack}>Back</GlassButton><GlassButton variant="primary" testId="dl-page-get" disabled={!chosen.length || busy !== null} loading={busy !== null} onClick={() => onGet(chosen, own && folder.trim() ? folder.trim() : null)}>{busy ? `Adding ${n(busy[0])} of ${n(busy[1])}` : chosen.length === 1 ? 'Download 1 file' : `Download ${n(chosen.length)} files`}</GlassButton></footer>
    </div>
  );
};
