import React, { useEffect, useState } from 'react';
import { ExternalLink, FolderOpen, Music } from 'lucide-react';
import { formatBytes, getFileUrl, nexusRpc, openOutputFile, revealOutputFile } from '../api/client';
import { GlassButton, GlassModal } from './GlassUI';
import { MediaTransport } from './MediaTransport';
import { PdfPages } from './PdfPages';

export type FileKind = 'video' | 'audio' | 'image' | 'pdf' | 'archive' | 'document' | 'other';

const KINDS: [FileKind, string[]][] = [
  ['video', ['mp4', 'webm', 'mov', 'mkv', 'm4v', 'avi']],
  ['audio', ['mp3', 'm4a', 'wav', 'flac', 'ogg', 'opus', 'aac']],
  ['image', ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp', 'svg', 'avif']],
  ['pdf', ['pdf']],
  ['archive', ['zip', '7z', 'tar', 'gz', 'rar']],
  ['document', ['txt', 'csv', 'md', 'docx', 'xlsx', 'pptx']],
];

export function fileKind(name: string): FileKind {
  const ext = (name.split('.').pop() || '').toLowerCase();
  return KINDS.find(([, list]) => list.includes(ext))?.[0] ?? 'other';
}

export interface QuickLookItem {
  path: string;
  title: string;
  note?: string;
  size?: number | null;
  cover?: string | null;
}

/** Look at a finished file without leaving the page. */
export const QuickLook: React.FC<{
  item: QuickLookItem | null;
  onClose: () => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ item, onClose, notify }) => {
  // The dialog keeps its content while it closes.
  const [shown, setShown] = useState<QuickLookItem | null>(item);
  const [failed, setFailed] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  useEffect(() => {
    if (!item) return undefined;
    setShown(item);
    setFailed(false);
    setWords(null);
    if (!/\.(txt|csv|tsv|md|log)$/i.test(item.path)) return undefined;
    let gone = false;
    nexusRpc<{ content: string }>('file_preview_text', { path: item.path })
      .then((r) => !gone && setWords(r.content))
      .catch(() => !gone && setFailed(true));
    return () => {
      gone = true;
    };
  }, [item]);
  if (!shown) return null;
  const kind = fileKind(shown.path);
  const src = getFileUrl(shown.path, true);
  const cover = shown.cover ? getFileUrl(shown.cover, true) : undefined;
  const note = [shown.note, shown.size ? formatBytes(shown.size) : ''].filter(Boolean).join(', ');
  return (
    <GlassModal
      open={item !== null}
      title={shown.title}
      subtitle={note}
      onClose={onClose}
      maxWidth={kind === 'video' || kind === 'image' || kind === 'pdf' ? 'max-w-3xl' : words !== null ? 'max-w-2xl' : 'max-w-lg'}
      testId="quick-look"
    >
      {kind === 'audio' && (
        <div className="nx-look-cover">{cover ? <img src={cover} alt="" /> : <Music className="w-10 h-10" />}</div>
      )}
      {(kind === 'video' || kind === 'audio') && !failed && (
        <MediaTransport key={shown.path} src={src} kind={kind} poster={cover} autoPlay testIdPrefix="look" onFailed={() => setFailed(true)} />
      )}
      {kind === 'image' && !failed && (
        <img className="nx-look-image" src={src} alt={shown.title} onError={() => setFailed(true)} />
      )}
      {kind === 'pdf' && !failed && <PdfPages key={shown.path} src={src} onFailed={() => setFailed(true)} />}
      {words !== null && <pre className="nx-look-text">{words || 'The file is empty.'}</pre>}
      {failed && (
        <p className="text-sm text-[var(--text-secondary)]">
          This file cannot be shown inside NEXUS. Your own program can open it.
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <GlassButton
          variant="secondary"
          onClick={async () => {
            if (!(await revealOutputFile(shown.path))) notify('The folder could not be opened.', 'error');
          }}
        >
          <FolderOpen className="w-4 h-4" /> Show in folder
        </GlassButton>
        <GlassButton
          variant="primary"
          onClick={() => {
            openOutputFile(shown.path).catch((e: unknown) =>
              notify(e instanceof Error ? e.message : 'The file could not be opened.', 'error')
            );
          }}
        >
          <ExternalLink className="w-4 h-4" /> {kind === 'video' || kind === 'audio' ? 'Open in your player' : 'Open in your own program'}
        </GlassButton>
      </div>
    </GlassModal>
  );
};
