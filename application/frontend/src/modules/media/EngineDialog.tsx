import React, { useState } from 'react';
import { Check } from 'lucide-react';
import type { MediaEngineStatus } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { explain } from './model';
import { installComponent } from './mediaStore';
import type { Notify } from './actions';

type Part = 'yt-dlp' | 'ffmpeg' | 'deno' | 'gallery-dl';

const STEP = { downloading: 'Downloading', verifying: 'Checking it against the published checksum', unpacking: 'Unpacking' } as const;

function age(days: number | null): string {
  if (days === null) return '';
  if (days <= 0) return 'released today';
  if (days === 1) return 'released yesterday';
  if (days < 60) return `released ${days} days ago`;
  return `released ${Math.round(days / 30)} months ago`;
}

/** The programs behind the downloader: what they are for and how old they are. */
export const EngineDialog: React.FC<{ open: boolean; onClose: () => void; engine: MediaEngineStatus | null; notify: Notify }> = ({ open, onClose, engine, notify }) => {
  const [asked, setAsked] = useState<Part | null>(null);
  const job = engine?.installing ?? null;
  const busy = job !== null || asked !== null;

  const run = async (part: Part, force: boolean, name: string) => {
    setAsked(part);
    try {
      await installComponent(part, force);
      notify(`${name} is ready.`, 'success');
    } catch (e: unknown) {
      const x = explain(e instanceof Error ? e.message : String(e));
      notify(`${name} could not be installed. ${x.raw ?? x.text}`, 'error');
    } finally {
      setAsked(null);
    }
  };

  const parts: {
    id: Part;
    name: string;
    what: string;
    have: boolean;
    version: string;
    old?: boolean;
    action: { label: string; force: boolean } | null;
    hint?: string;
  }[] = [
    {
      id: 'yt-dlp',
      name: 'Video engine',
      what: 'yt-dlp, an open-source program that reads video sites. Sites change often, so it needs updates.',
      have: engine?.ytdlp_available === true,
      version: engine?.ytdlp_version ? [engine.ytdlp_version, age(engine.ytdlp_age_days)].filter(Boolean).join(', ') : '',
      old: (engine?.ytdlp_age_days ?? 0) > 45,
      action: { label: engine?.ytdlp_available ? 'Update' : 'Install', force: engine?.ytdlp_available === true },
    },
    {
      id: 'ffmpeg',
      name: 'FFmpeg',
      what: 'Joins the video and audio of high qualities and converts audio to MP3 or WAV.',
      have: engine?.ffmpeg_available === true,
      version: engine?.ffmpeg_version ?? '',
      action: engine && !engine.ffmpeg_available && engine.ffmpeg_installable ? { label: 'Install', force: false } : null,
      hint: engine && !engine.ffmpeg_available && !engine.ffmpeg_installable ? 'Install it with the package manager of your system, for example: sudo apt install ffmpeg' : undefined,
    },
    {
      id: 'gallery-dl', name: 'Public albums', what: 'gallery-dl lists photos and videos without using an account.',
      have: !!engine?.gallery_available, version: engine?.gallery_version ?? '',
      action: engine?.gallery_installable ? {label: engine.gallery_available ? 'Install verified version' : 'Install gallery-dl', force: engine.gallery_available} : null,
      hint: engine && !engine.gallery_installable ? 'Install gallery-dl for your system and add it to PATH.' : undefined,
    },
    {
      id: 'deno',
      name: 'JavaScript runtime',
      what: 'YouTube needs one to offer every quality.',
      have: engine?.js_runtime != null,
      version: engine?.js_runtime ? `${engine.js_runtime === 'deno' ? 'Deno' : 'Node.js'} ${engine.js_runtime_version ?? ''}`.trim() : '',
      action: engine && !engine.js_runtime ? { label: 'Install Deno', force: false } : null,
    },
  ];

  return (
    <GlassModal open={open} title="Behind the downloader" subtitle="Downloaded from their official pages and checked before use." onClose={onClose} maxWidth="max-w-xl" testId="media-engine-dialog">
      <ul className="md-engine">
        {parts.map((p) => {
          const mine = job?.component === p.id ? job : null;
          const part = mine?.total_bytes ? mine.downloaded_bytes / mine.total_bytes : null;
          return (
            <li key={p.id} data-testid={`media-engine-${p.id}`}>
              <div className="md-engine-text">
                <strong>
                  {p.name}
                  {p.have && !p.old && <Check className="w-4 h-4" strokeWidth={2.6} />}
                </strong>
                <p>{p.what}</p>
                <small data-tone={p.old ? 'warn' : undefined}>
                  {mine
                    ? `${STEP[mine.phase]}${mine.phase === 'downloading' ? `, ${formatBytes(mine.downloaded_bytes)}${mine.total_bytes ? ` of ${formatBytes(mine.total_bytes)}` : ''}` : ''}`
                    : p.have
                      ? p.version || 'Installed'
                      : (p.hint ?? 'Not installed')}
                </small>
                {mine && (
                  <span className="md-engine-bar" data-busy={part === null || mine.phase !== 'downloading'}>
                    <i style={{ transform: `scaleX(${part !== null && mine.phase === 'downloading' ? part : 1})` }} />
                  </span>
                )}
              </div>
              {p.action && (
                <GlassButton
                  variant={p.have && !p.old ? 'secondary' : 'primary'}
                  disabled={busy}
                  loading={asked === p.id || mine !== null}
                  onClick={() => void run(p.id, p.action!.force, p.name)}
                >
                  {p.action.label}
                </GlassButton>
              )}
            </li>
          );
        })}
      </ul>
    </GlassModal>
  );
};
