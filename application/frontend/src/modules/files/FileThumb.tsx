import React, { useEffect, useState } from 'react';
import { AudioLines, File as FileIcon, FileText, Film, Image as ImageIcon, Package, type LucideIcon } from 'lucide-react';
import type { Kind } from './formats';

const ICON: Record<Kind, LucideIcon> = {
  video: Film,
  audio: AudioLines,
  image: ImageIcon,
  document: FileText,
  archive: Package,
  other: FileIcon,
};

/** A small picture of a file: the picture itself, or a sheet with its format. */
export const FileThumb: React.FC<{ kind: Kind; ext: string; src?: string | null; children?: React.ReactNode }> = ({ kind, ext, src, children }) => {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [src]);
  const Icon = ICON[kind];
  return (
    <span className="fw-thumb" data-kind={kind} data-picture={Boolean(src && !broken)}>
      {src && !broken ? (
        <img src={src} alt="" loading="lazy" decoding="async" draggable={false} onError={() => setBroken(true)} />
      ) : (
        <>
          <Icon className="w-[18px] h-[18px]" strokeWidth={1.8} />
          <em>{ext ? ext.slice(0, 4).toUpperCase() : 'FILE'}</em>
        </>
      )}
      {children}
    </span>
  );
};
