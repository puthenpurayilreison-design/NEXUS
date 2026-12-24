import React, { useRef } from 'react';
import { LockOpen } from 'lucide-react';
import type { ModuleId } from '../../types/nexus';
import { useActivity } from '../../state/activity';
import { isMotionDisabled } from '../../utils/motion';
import { GROUPS } from './tools';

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
