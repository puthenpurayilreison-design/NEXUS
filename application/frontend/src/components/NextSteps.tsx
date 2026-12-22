/** What to do next with a finished file: a few buttons under the newest one, and the same in every "more" menu. */
import React, { useState } from 'react';
import type { ModuleId } from '../types/nexus';
import { stepsFor, takeTo, type Step } from '../utils/next';
import { onPhone } from '../utils/phone';
import type { MenuAction } from './ActionMenu';
import { Busy } from './sea';

interface Made { path: string; name: string; size?: number | null }
type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;

const go = async (s: Step, file: Made, notify: Notify): Promise<void> => {
  try {
    if (!(await takeTo(s, file))) notify('This file is not there any more, or too large to be passed on. Open the tool and choose it there.', 'error');
  } catch {
    notify('The file could not be passed on.', 'error');
  }
};
/** The same steps as lines of a menu. */
export const nextActions = (file: Made, from: ModuleId, notify: Notify, most = 3): MenuAction[] =>
  stepsFor([file], from).slice(0, most).map((s, i) => ({ id: `next-${s.id}`, label: s.label, icon: s.icon, apart: i === 0, run: () => void go(s, file, notify) }));

export const NextSteps: React.FC<{ file: Made; from: ModuleId; notify: Notify; most?: number }> = ({ file, from, notify, most = 3 }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const steps = stepsFor([file], from).slice(0, onPhone ? 2 : most);
  if (!steps.length) return null;
  return (
    <div className="nx-next" data-testid="next-steps">
      <span>Next</span>
      {steps.map((s) => (
        <button key={s.id} type="button" className="nx-next-do" disabled={busy !== null} data-testid={`next-${s.id}`} onClick={() => { setBusy(s.id); void go(s, file, notify).finally(() => setBusy(null)); }}>
          {busy === s.id ? <Busy size={15} /> : <s.icon size={15} />} {s.label}
        </button>
      ))}
    </div>
  );
};
