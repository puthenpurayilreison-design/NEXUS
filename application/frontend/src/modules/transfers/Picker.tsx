/** What to send: files and folders, dropped or chosen, with their names and sizes. The same list goes out as a link or to a phone nearby. */
import React, { useRef } from 'react';
import { FileCheck2, FileText, Film, FolderOpen, Image as ImageIcon, Music, Package, Plus, Send, Upload, X } from 'lucide-react';
import { formatBytes } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { fileKind } from '../../components/QuickLook';
import { LANG } from '../../utils/lang';
import { filesOf } from '../files/bench';
import { isMany, pick, plain, total, type Picked } from './model';

const ICON: Record<string, React.FC<{ size?: number }>> = { image: ImageIcon, video: Film, audio: Music, pdf: FileText, document: FileText };
/** Rings that spread from the file, like a sonar: still while nothing goes out. The arc is what has really been sent. */
const Sonar: React.FC<{ state: 'idle' | 'ready' | 'sending'; part: number | null }> = ({ state, part }) => (
  <span className="tr-sonar" data-state={state} aria-hidden="true">
    <i /><i /><i />
    <svg viewBox="0 0 120 120">
      <circle cx="60" cy="60" r="38" />
      {part !== null && <circle cx="60" cy="60" r="38" pathLength={100} strokeDasharray={`${Math.min(100, part * 100)} 100`} data-part="true" transform="rotate(-90 60 60)" />}
    </svg>
    <b key={state}>{state === 'ready' ? <FileCheck2 className="nx-draw" strokeWidth={1.7} /> : state === 'sending' ? <Send className="nx-draw" strokeWidth={1.7} /> : <Upload strokeWidth={1.7} />}</b>
  </span>
);

export const Picker: React.FC<{
  list: Picked[]; onAdd: (more: Picked[]) => void; onList: (list: Picked[]) => void;
  name: string; onName: (name: string) => void; busy: boolean; over: boolean; note: string;
  /** What is going out right now, 0 to 1. */
  part: number | null;
}> = ({ list, onAdd, onList, name, onName, busy, over, note, part }) => {
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null), many = isMany(list);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => { const got = filesOf(e.target.files).list; e.target.value = ''; if (got.length) onAdd(pick(got)); };
  const inputs = <>
    <input ref={files} hidden type="file" multiple data-testid="transfers-file" onChange={take} />
    <input ref={folder} hidden type="file" multiple data-testid="transfers-folder" webkitdirectory="true" onChange={take} />
  </>;
  if (!list.length) {
    return (
      <div className="tr-pick" data-over={over || undefined}>
        <Sonar state={part !== null ? 'sending' : 'idle'} part={part} />
        <strong>{over ? 'Let go anywhere' : 'Drop files or a folder here'}</strong>
        <small>{note}</small>
        <div className="tr-pick-do">
          <GlassButton disabled={busy} onClick={() => files.current?.click()} icon={<Plus size={16} />}>Choose files</GlassButton>
          <GlassButton disabled={busy} variant="ghost" onClick={() => folder.current?.click()} icon={<FolderOpen size={16} />}>A folder</GlassButton>
        </div>
        {inputs}
      </div>
    );
  }
  return (
    <div className="tr-list" data-over={over || undefined} data-testid="transfers-picked">
      <header>
        <strong>{over ? 'Let go to add them' : `${list.length.toLocaleString(LANG)} ${list.length === 1 ? 'file' : 'files'}, ${formatBytes(total(list))}`}</strong>
        <button type="button" className="rw-btn" disabled={busy} onClick={() => files.current?.click()}><Plus size={14} /> Add</button>
        <button type="button" className="nx-icon-btn" disabled={busy} aria-label="Take all of them out" title="Take all of them out" onClick={() => onList([])}><X size={16} /></button>
      </header>
      {many && (
        <label className="tr-name"><span>Together as</span><span><input type="text" value={name} maxLength={100} spellCheck={false} disabled={busy} data-testid="transfers-name" onChange={(e) => onName(e.target.value)} /><em>.zip</em></span></label>
      )}
      <ul>
        {list.map((p) => {
          const Icon = ICON[fileKind(p.name)] ?? Package, short = plain(p.name), dir = p.name.slice(0, -short.length - 1);
          return (
            <li key={p.key}>
              <Icon size={17} />
              <span><strong title={p.name}>{short}</strong><small>{[dir, p.size === null ? '' : formatBytes(p.size)].filter(Boolean).join(', ')}</small></span>
              <button type="button" className="nx-icon-btn" disabled={busy} aria-label={`Take out ${short}`} title="Take out" onClick={() => onList(list.filter((x) => x !== p))}><X size={15} /></button>
            </li>
          );
        })}
      </ul>
      {inputs}
    </div>
  );
};
