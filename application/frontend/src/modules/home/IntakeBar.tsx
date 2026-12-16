import React, { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  ArrowDownToLine,
  Film,
  FileText,
  Image as ImageIcon,
  Layers,
  Link2,
  Minimize2,
  Music,
  Package,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { fileKind } from '../../components/QuickLook';
import { detectMediaPlatform, SUPPLIED_PLATFORM_LOGOS } from '../../utils/platformDetect';
import { handOff } from '../../utils/handoff';
import { isMotionDisabled } from '../../utils/motion';

const KIND_ICON = {
  video: Film,
  audio: Music,
  image: ImageIcon,
  pdf: FileText,
  archive: Package,
  document: FileText,
  other: Package,
} as const;

function asLink(text: string): string | null {
  const t = text.trim();
  if (!t || /\s/.test(t)) return null;
  const full = /^https?:\/\//i.test(t) ? t : /^[\w-]+(\.[\w-]+)+\//.test(t) ? `https://${t}` : null;
  if (!full) return null;
  try {
    return new URL(full).toString();
  } catch {
    return null;
  }
}

interface Choice {
  label: string;
  module: ModuleId;
  intent?: string;
  icon: React.FC<{ className?: string }>;
}

/** What NEXUS can do with these files, the most likely first. */
function choicesFor(files: File[]): Choice[] {
  const kinds = new Set(files.map((f) => fileKind(f.name)));
  const only = (...k: string[]) => [...kinds].every((x) => k.includes(x));
  const convert: Choice = { label: 'Convert', module: 'converter', icon: RefreshCw };
  const compress: Choice = { label: 'Compress', module: 'compressor', icon: Minimize2 };
  if (only('pdf')) {
    return [
      { ...compress, label: 'Make smaller', module: 'images-pdf', intent: 'compress' },
      ...(files.length > 1 ? [{ label: 'Merge', module: 'images-pdf' as ModuleId, intent: 'merge-split', icon: Layers }] : []),
    ];
  }
  if (only('image')) {
    return [convert, compress, { label: 'Make a PDF', module: 'images-pdf', intent: 'images-to-pdf', icon: Layers }];
  }
  if (only('video')) return [convert, compress];
  if (only('audio')) return [convert];
  if (only('document')) return [convert, { ...compress, label: 'Pack into a ZIP' }];
  return [{ ...compress, label: files.length > 1 ? 'Pack into a ZIP' : 'Compress' }];
}

/**
 * The shortest way into NEXUS: a link or some files, and it offers what it can
 * do with them. Files can be dropped anywhere on Home.
 */
export const IntakeBar: React.FC<{ onNavigate: (m: ModuleId) => void }> = ({ onNavigate }) => {
  const [text, setText] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [over, setOver] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const still = isMotionDisabled();

  useEffect(() => {
    let depth = 0;
    const hasFiles = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).includes('Files');
    const hasText = (e: DragEvent) => Array.from(e.dataTransfer?.types ?? []).some((t) => t === 'text/uri-list' || t === 'text/plain');
    const enter = (e: DragEvent) => {
      if (!hasFiles(e) && !hasText(e)) return;
      depth += 1;
      setOver(true);
    };
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const move = (e: DragEvent) => {
      if (hasFiles(e) || hasText(e)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      depth = 0;
      setOver(false);
      if (e.defaultPrevented) return;
      const list = Array.from(e.dataTransfer?.files ?? []);
      if (list.length) {
        e.preventDefault();
        setText('');
        setFiles(list);
        return;
      }
      const link = asLink(e.dataTransfer?.getData('text/uri-list') || e.dataTransfer?.getData('text/plain') || '');
      if (link) {
        e.preventDefault();
        setFiles([]);
        setText(link);
      }
    };
    window.addEventListener('dragenter', enter);
    window.addEventListener('dragleave', leave);
    window.addEventListener('dragover', move);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragenter', enter);
      window.removeEventListener('dragleave', leave);
      window.removeEventListener('dragover', move);
      window.removeEventListener('drop', drop);
    };
  }, []);

  const link = asLink(text);
  const platform = link ? detectMediaPlatform(link) : null;
  const logo = platform ? SUPPLIED_PLATFORM_LOGOS[platform] : null;

  const send = (module: ModuleId, extra: { url?: string; files?: File[]; intent?: string }) => {
    handOff({ module, ...extra });
    onNavigate(module);
  };
  const choices = files.length ? choicesFor(files) : [];
  const total = files.reduce((a, f) => a + f.size, 0);

  return (
    <section className="nx-card home-intake" data-over={over} data-testid="home-intake" aria-label="Start with a link or files">
      <AnimatePresence mode="popLayout" initial={false}>
        {files.length === 0 ? (
          <motion.form
            key="link"
            className="home-intake-row"
            initial={still ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: -10 }}
            transition={{ duration: still ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
            onSubmit={(e) => {
              e.preventDefault();
              if (link) send('media', { url: link });
            }}
          >
            <span className="home-intake-mark" aria-hidden="true">
              {logo ? <img src={logo.assetPath} alt="" /> : over ? <ArrowDownToLine className="w-5 h-5" /> : <Link2 className="w-5 h-5" />}
            </span>
            <input
              type="text"
              inputMode="url"
              spellCheck={false}
              autoComplete="off"
              data-testid="home-intake-input"
              aria-label="Paste a link"
              placeholder={over ? 'Let go to choose what to do' : 'Paste a link, or drop files anywhere on this page'}
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            {text && (
              <button type="button" className="nx-icon-btn" aria-label="Clear" title="Clear" onClick={() => setText('')}>
                <X className="w-4 h-4" />
              </button>
            )}
            {link ? (
              <>
                <GlassButton type="button" variant="secondary" onClick={() => send('downloads', { url: link })}>
                  Download the file
                </GlassButton>
                <GlassButton type="submit" variant="primary" testId="home-intake-media">
                  Save video or audio
                </GlassButton>
              </>
            ) : (
              <GlassButton type="button" variant="secondary" onClick={() => picker.current?.click()} testId="home-intake-pick">
                <Plus className="w-4 h-4" /> Choose files
              </GlassButton>
            )}
          </motion.form>
        ) : (
          <motion.div
            key="files"
            className="home-intake-row"
            initial={still ? false : { opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={still ? { opacity: 0 } : { opacity: 0, y: -10 }}
            transition={{ duration: still ? 0 : 0.2, ease: [0.22, 1, 0.36, 1] }}
          >
            <ul className="home-chips">
              {files.slice(0, 3).map((f) => {
                const Icon = KIND_ICON[fileKind(f.name)];
                return (
                  <li key={`${f.name}${f.size}`} title={f.name}>
                    <Icon className="w-3.5 h-3.5" />
                    <span>{f.name}</span>
                  </li>
                );
              })}
              {files.length > 3 && <li>{files.length - 3} more</li>}
              <li className="home-chips-sum">{formatBytes(total)}</li>
            </ul>
            <button type="button" className="nx-icon-btn" aria-label="Remove these files" title="Remove" onClick={() => setFiles([])}>
              <X className="w-4 h-4" />
            </button>
            {choices.map((c, i) => (
              <GlassButton
                key={c.label}
                variant={i === 0 ? 'primary' : 'secondary'}
                testId={`home-intake-${c.module}-${i}`}
                onClick={() => send(c.module, { files, intent: c.intent })}
              >
                <c.icon className="w-4 h-4" /> {c.label}
              </GlassButton>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
      <input
        ref={picker}
        type="file"
        multiple
        hidden
        onChange={(e) => {
          setFiles(Array.from(e.target.files ?? []));
          e.target.value = '';
        }}
      />
    </section>
  );
};
