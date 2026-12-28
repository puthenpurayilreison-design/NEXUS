import React, { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, Film, FolderOpen, Image as ImageIcon, Music, Package, Play } from 'lucide-react';
import type { ModuleId, RecentFileEntry } from '../../types/nexus';
import { formatBytes, getFileUrl, openOutputFile, revealOutputFile } from '../../api/client';
import { FileKind, QuickLook, QuickLookItem, fileKind } from '../../components/QuickLook';
import { isMotionDisabled } from '../../utils/motion';
import { ago } from './model';

const ICON: Record<FileKind, React.FC<{ className?: string }>> = {
  video: Film,
  audio: Music,
  image: ImageIcon,
  pdf: FileText,
  archive: Package,
  document: FileText,
  other: Package,
};

const FROM: [RegExp, string][] = [
  [/^Media/i, 'Media'],
  [/Download/i, 'Download'],
  [/Convert/i, 'Converted'],
  [/Compress/i, 'Compressed'],
  [/PDF/i, 'PDF Studio'],
];

const Card: React.FC<{
  f: RecentFileEntry;
  onLook: (i: QuickLookItem) => void;
  onReveal: (f: RecentFileEntry) => void;
  onOpen: (f: RecentFileEntry) => void;
}> = ({ f, onLook, onReveal, onOpen }) => {
  const [broken, setBroken] = useState(false);
  const kind = fileKind(f.name);
  const Icon = ICON[kind];
  const picture = f.cover_path ?? (kind === 'image' ? f.path : null);
  const looks = kind === 'video' || kind === 'audio' || kind === 'image';
  return (
    <li className="home-file">
      <button
        type="button"
        className="home-file-look"
        data-kind={kind}
        aria-label={looks ? `Look at ${f.name}` : `Open ${f.name}`}
        onClick={() => (looks ? onLook({ path: f.path, title: f.name, size: f.size_bytes, cover: f.cover_path }) : onOpen(f))}
      >
        {picture && !broken ? (
          <img src={getFileUrl(picture, true)} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} />
        ) : (
          <Icon className="w-8 h-8" />
        )}
        {(kind === 'video' || kind === 'audio') && (
          <span className="home-file-play" aria-hidden="true">
            <Play className="w-4 h-4" />
          </span>
        )}
        <span className="home-file-ext">{(f.name.split('.').pop() || '').toUpperCase().slice(0, 5)}</span>
      </button>
      <div className="home-file-text">
        <span className="nx-act-title" title={f.name}>{f.name}</span>
        <span className="nx-act-sub">
          {FROM.find(([r]) => r.test(f.source_module))?.[1] ?? f.source_module}, {formatBytes(f.size_bytes, 0)}
        </span>
        <span className="nx-act-sub">{ago(f.completed_at)}</span>
      </div>
      <button type="button" className="nx-icon-btn home-file-folder" title="Show in folder" aria-label={`Show ${f.name} in its folder`} onClick={() => onReveal(f)}>
        <FolderOpen className="w-4 h-4" />
      </button>
    </li>
  );
};

/** The last finished files, with a picture where there is one. */
export const RecentShelf: React.FC<{
  files: RecentFileEntry[];
  onNavigate: (m: ModuleId) => void;
  notify: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ files, onNavigate, notify }) => {
  const [look, setLook] = useState<QuickLookItem | null>(null);
  const rail = useRef<HTMLUListElement>(null);
  const here = files.filter((f) => f.exists);
  const slide = (dir: number) => rail.current?.scrollBy({ left: dir * rail.current.clientWidth * 0.8, behavior: isMotionDisabled() ? 'auto' : 'smooth' });
  return (
    <section className="nx-card home-recent" data-testid="home-recent" aria-label="Recent files">
      <header className="home-head">
        <h3>Recent files</h3>
        {here.length > 4 && (
          <span className="home-arrows">
            <button type="button" className="nx-icon-btn" aria-label="Earlier files on the left" onClick={() => slide(-1)}>
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button type="button" className="nx-icon-btn" aria-label="More files on the right" onClick={() => slide(1)}>
              <ChevronRight className="w-4 h-4" />
            </button>
          </span>
        )}
      </header>
      {here.length === 0 ? (
        <div className="home-empty">
          <p>Files you download, convert or compress land here, ready to open.</p>
          <div className="home-links">
            <button type="button" className="home-more" onClick={() => onNavigate('converter')}>
              Convert a file <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <button type="button" className="home-more" onClick={() => onNavigate('images-pdf')}>
              Work on a PDF <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : (
        <ul ref={rail} className="home-shelf">
          {here.map((f) => (
            <Card
              key={f.path}
              f={f}
              onLook={setLook}
              onOpen={(x) =>
                openOutputFile(x.path).catch((e: unknown) =>
                  notify(e instanceof Error ? e.message : 'The file could not be opened.', 'error')
                )
              }
              onReveal={async (x) => {
                if (!(await revealOutputFile(x.path))) notify('The folder could not be opened.', 'error');
              }}
            />
          ))}
        </ul>
      )}
      <QuickLook item={look} onClose={() => setLook(null)} notify={notify} />
    </section>
  );
};
