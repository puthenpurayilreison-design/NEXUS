import React, { useEffect, useState } from 'react';
import { Film, Image as ImageIcon, Music } from 'lucide-react';
import { getFileUrl } from '../../api/client';
import type { Mode } from './model';

const ICON = { video: Film, audio: Music, image: ImageIcon } as const;

/**
 * A picture that never leaves a broken frame. Order: the copy kept on disk, the
 * address given by the site, the same address asked for by the engine (some
 * sites refuse pictures to other pages), and a symbol.
 */
export const Cover: React.FC<{
  path?: string | null;
  url?: string | null;
  kind: Mode;
  alt?: string;
  className?: string;
  eager?: boolean;
  /** A plain video file without a picture: its own frame is the cover. */
  film?: string | null;
  onRatio?: (r: number) => void;
}> = ({ path, url, kind, alt = '', className = '', eager, film, onRatio }) => {
  const remote = url && /^https?:/i.test(url) ? url : null;
  const tries = [
    path ? getFileUrl(path, true) : null,
    remote,
    remote ? `./api/live/logo?url=${encodeURIComponent(remote)}` : null,
  ].filter((x): x is string => Boolean(x));
  const [at, setAt] = useState(0);
  const first = tries[0] ?? '';
  useEffect(() => setAt(0), [first]);
  const Icon = ICON[kind];
  const src = tries[at];
  const [noFilm, setNoFilm] = useState(false);
  useEffect(() => setNoFilm(false), [film]);
  return (
    <span className={`md-cover ${className}`} data-kind={kind}>
      {src ? (
        <img
          key={src}
          src={src}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onLoad={(e) => {
            const { naturalWidth: w, naturalHeight: h } = e.currentTarget;
            if (w && h) onRatio?.(w / h);
          }}
          onError={() => setAt((n) => n + 1)}
        />
      ) : film && !noFilm ? (
        <video
          src={`${film}#t=1.5`}
          muted
          playsInline
          preload="metadata"
          tabIndex={-1}
          aria-hidden="true"
          onLoadedMetadata={(e) => {
            const { videoWidth: w, videoHeight: h } = e.currentTarget;
            if (w && h) onRatio?.(w / h);
            else setNoFilm(true);
          }}
          onError={() => setNoFilm(true)}
        />
      ) : (
        <Icon className="md-cover-icon" strokeWidth={1.6} />
      )}
    </span>
  );
};
