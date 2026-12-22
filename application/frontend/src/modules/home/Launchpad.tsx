import React, { useRef } from 'react';
import {
  ArrowDownToLine,
  Bot,
  Cpu,
  Globe,
  Hourglass,
  Layers,
  Lock,
  LockOpen,
  Mail,
  Minimize2,
  QrCode,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Tv,
  WandSparkles,
} from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { useActivity } from '../../state/activity';
import { isMotionDisabled } from '../../utils/motion';

interface App {
  id: ModuleId;
  label: string;
  hint: string;
  icon: React.FC<{ className?: string }>;
}

const GROUPS: App[][] = [
  [
    { id: 'media', label: 'Media', hint: 'Save video and audio from a link', icon: Globe },
    { id: 'downloads', label: 'Downloads', hint: 'Files with pause and resume', icon: ArrowDownToLine },
    { id: 'live', label: 'IPTV', hint: 'Your own TV playlists', icon: Tv },
    { id: 'transfers', label: 'Send', hint: 'A file as a link that expires', icon: Send },
  ],
  [
    { id: 'converter', label: 'Convert', hint: 'Video, audio, pictures, documents', icon: RefreshCw },
    { id: 'compressor', label: 'Compress', hint: 'Smaller files and ZIP archives', icon: Minimize2 },
    { id: 'images-pdf', label: 'PDF', hint: 'Merge, split, shrink, clean', icon: Layers },
    { id: 'imgworkshop', label: 'Images', hint: 'Cut out backgrounds, design posters', icon: WandSparkles },
    { id: 'qr', label: 'QR', hint: 'Create and scan codes', icon: QrCode },
  ],
  [
    { id: 'ai', label: 'AI', hint: 'A local assistant, offline', icon: Bot },
    { id: 'count', label: 'Count', hint: 'Countdowns to your moments', icon: Hourglass },
    { id: 'vault', label: 'Vault', hint: 'Encrypted passwords and notes', icon: Lock },
    { id: 'security', label: 'Security', hint: 'Hide what is private, lock your files', icon: ShieldCheck },
    { id: 'tempmail', label: 'Temp Mail', hint: 'Throwaway inbox', icon: Mail },
    { id: 'tempnumber', label: 'Temp SMS', hint: 'Public numbers for SMS', icon: Smartphone },
  ],
  [
    { id: 'analyzer', label: 'Analyzer', hint: 'Hardware and benchmarks', icon: Cpu },
    { id: 'cleaner', label: 'Cleaner', hint: 'Free up space safely', icon: Sparkles },
    { id: 'settings', label: 'Settings', hint: 'Themes, limits, backup', icon: Settings },
  ],
];

const REACH = 128;

/**
 * All pages as a dock. Icons near the pointer come closer, like in macOS; a
 * page that is working shows how many jobs it has.
 */
export const Launchpad: React.FC<{ vaultOpen: boolean; onNavigate: (m: ModuleId) => void }> = ({ vaultOpen, onNavigate }) => {
  const { items } = useActivity();
  const dock = useRef<HTMLDivElement>(null);
  const raf = useRef(0);

  const lean = (x: number | null, y = 0) => {
    if (isMotionDisabled()) return;
    cancelAnimationFrame(raf.current);
    raf.current = requestAnimationFrame(() => {
      dock.current?.querySelectorAll<HTMLElement>('.home-app-icon').forEach((el) => {
        if (x === null) {
          el.style.setProperty('--near', '0');
          return;
        }
        // offset* ignores the scale, so the size never feeds back on itself.
        const box = (el.parentElement as HTMLElement).getBoundingClientRect();
        const d = Math.hypot(x - (box.left + box.width / 2), (y - (box.top + 30)) * 1.15);
        const k = Math.max(0, 1 - d / REACH);
        el.style.setProperty('--near', (k * k * (3 - 2 * k)).toFixed(3));
      });
    });
  };

  return (
    <nav
      className="nx-card home-dock"
      aria-label="All pages"
      data-testid="home-launchpad"
      ref={dock}
      onPointerMove={(e) => e.pointerType === 'mouse' && lean(e.clientX, e.clientY)}
      onPointerLeave={() => lean(null)}
    >
      {GROUPS.map((g) => (
        <div key={g[0].id} className="home-dock-group" style={{ ['--n' as string]: g.length }}>
          {g.map((a) => {
            const busy = items.filter((i) => i.module === a.id).length;
            const Icon = a.id === 'vault' && vaultOpen ? LockOpen : a.icon;
            return (
              <button
                key={a.id}
                type="button"
                className="home-app"
                title={a.hint}
                data-testid={`home-app-${a.id}`}
                onClick={() => onNavigate(a.id)}
              >
                <span className="home-app-icon">
                  <Icon className="w-6 h-6" />
                  {busy > 0 && <span className="home-app-badge">{busy}</span>}
                </span>
                <span className="home-app-label">{a.label}</span>
                {busy > 0 && <span className="sr-only">{busy} running</span>}
              </button>
            );
          })}
        </div>
      ))}
    </nav>
  );
};
