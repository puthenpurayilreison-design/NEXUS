/** NEXUS Security: hide what is private in pictures and PDFs, and lock files and folders
 *  with a password. Everything happens on this computer. */
import React, { useState } from 'react';
import { EyeOff, LockKeyhole, ShieldCheck } from 'lucide-react';
import { SegmentedGlassBar } from '../components/GlassUI';
import { Redact } from './security/Redact';
import { LockTab } from './security/LockTab';
import { useHandoff } from '../utils/handoff';
import '../styles/security.css';

type Notify = (message: string, tone?: 'info' | 'error' | 'success') => void;
type Part = 'hide' | 'lock';

export const Security: React.FC<{ notify: Notify }> = ({ notify }) => {
  const [part, setPart] = useState<Part>('hide'), [given, setGiven] = useState<{ part: Part; files: File[] } | null>(null);
  useHandoff('security', (h) => {
    const to: Part = h.intent === 'lock' ? 'lock' : 'hide';
    setPart(to);
    if (h.files?.length) setGiven({ part: to, files: h.files });
  });
  return (
    <div className="sx" data-testid="security-module">
      <div className="md-head">
        <div className="flex items-center gap-3 min-w-0">
          <div className="nexus-module-header-badge">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-2xl font-bold tracking-tight">NEXUS Security</h2>
            <p className="text-sm text-[var(--text-muted)]">Hide what is private. Lock what is yours. Nothing leaves this computer.</p>
          </div>
        </div>
        <SegmentedGlassBar<Part>
          layoutId="security-part"
          size="sm"
          ariaLabel="Part of NEXUS Security"
          value={part}
          onChange={setPart}
          options={[
            { id: 'hide', label: 'Hide', icon: <EyeOff className="w-3.5 h-3.5" />, testId: 'security-tab-hide' },
            { id: 'lock', label: 'Lock', icon: <LockKeyhole className="w-3.5 h-3.5" />, testId: 'security-tab-lock' },
          ]}
        />
      </div>
      {/* Both stay alive: what you were doing in one is there when you come back. */}
      <div hidden={part !== 'hide'} className="sx-view"><Redact notify={notify} active={part === 'hide'} given={given?.part === 'hide' ? given.files : null} /></div>
      <div hidden={part !== 'lock'} className="sx-view"><LockTab notify={notify} active={part === 'lock'} given={given?.part === 'lock' ? given.files : null} /></div>
    </div>
  );
};
