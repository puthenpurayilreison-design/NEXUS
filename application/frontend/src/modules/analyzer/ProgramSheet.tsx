/** PC Analyzer: one program, closed like with its own cross, or ended when it does not listen any more. */
import React, { useEffect, useRef, useState } from 'react';
import { FolderOpen, Lock, X } from 'lucide-react';
import type { ProcessSummary } from '../../types/nexus';
import { formatBytes, nexusRpc, revealOutputFile } from '../../api/client';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { programName } from '../../utils/hardware';
import { said, type Notify } from '../files/JobList';
import { poll } from '../../utils/poll';

interface Program { name: string; pids: number[]; path: string | null; windows: string[]; stuck: boolean; kept: string | null }
/** `asked`: its windows were told to close, `still`: some seconds later it is still there. */
type State = 'here' | 'asked' | 'still' | 'sure' | 'ending';

export const ProgramSheet: React.FC<{ name: string | null; now: ProcessSummary | null; notify: Notify; onClose: () => void }> = ({ name, now, notify, onClose }) => {
  const [p, setP] = useState<Program | null>(null), [state, setState] = useState<State>('here'), [blind, setBlind] = useState(''), shown = useRef('');
  if (name) shown.current = programName(name);
  useEffect(() => {
    if (!name) return undefined;
    let stop = () => undefined as void, off = false;
    setP(null); setState('here'); setBlind('');
    const look = () => nexusRpc<Program | null>('program_look', { name }), seen = (x: Program | null) => {
      if (off) return;
      setBlind('');
      if (x) return setP(x);
      off = true; stop();
      notify(`${programName(name)} is closed.`, 'success');
      onClose();
    };
    void look().then(seen, (e) => { if (!off) setBlind(said(e, 'It cannot be looked at now, so it cannot be closed from here.')); });
    stop = poll(700, look, seen);
    return () => { off = true; stop(); };
  }, [name]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state !== 'asked') return undefined; const t = window.setTimeout(() => setState((s) => (s === 'asked' ? 'still' : s)), 4000); return () => window.clearTimeout(t); }, [state]);
  const close = async () => { try { const r = await nexusRpc<{ windows: number }>('program_close', { name }); setState(r.windows ? 'asked' : 'still'); } catch (e) { notify(said(e, 'It could not be asked to close.'), 'error'); } };
  const end = async () => { setState('ending'); try { await nexusRpc('program_end', { name, confirmed: true }); } catch (e) { notify(said(e, 'It could not be ended.'), 'error'); setState('still'); } };
  const what = !p && blind ? blind : p?.stuck ? 'It does not answer any more. It may only be busy, and come back by itself.' : state === 'asked' ? 'It was told to close.' : state === 'still' ? (p?.windows.length ? 'It is still open. It may be asking whether something should be saved.' : 'It runs without a window, so it does not hear a request to close.') : '';
  return (
    <GlassModal open={name !== null} title={shown.current} subtitle={now ? `${now.cpu_pct.toFixed(1)}% of the processor, ${formatBytes(now.memory_bytes)} of memory${(now.count ?? 1) > 1 ? `, ${now.count} processes` : ''}` : undefined} onClose={onClose} testId="program-sheet" unsaved={false}>
      <div className="pc-sheet">
        {what && <p data-stuck={p?.stuck || undefined} role="status">{what}</p>}
        {!!p?.windows.length && <ul aria-label="Its windows">{p.windows.map((w, i) => <li key={`${w}${i}`} title={w}>{w}</li>)}</ul>}
        {p?.path && <button type="button" className="vt-link" onClick={() => void revealOutputFile(p.path!).then((ok) => { if (!ok) notify('Its folder could not be opened.', 'error'); })}><FolderOpen size={14} /> <span title={p.path}>{p.path}</span></button>}
        {p?.kept ? <p className="pc-kept"><Lock size={15} /> {p.kept}</p> : state === 'sure' || state === 'ending' ? (
          <div className="pc-sure"><p>What is not saved in it is lost.</p><footer><GlassButton variant="ghost" onClick={() => setState('still')}>Leave it</GlassButton><GlassButton variant="danger" testId="program-end-yes" loading={state === 'ending'} onClick={() => void end()}>End {shown.current}</GlassButton></footer></div>
        ) : (
          <footer>
            <GlassButton variant="ghost" testId="program-end" disabled={!p} onClick={() => setState('sure')}><X className="w-4 h-4" /> End it now</GlassButton>
            <GlassButton variant="primary" testId="program-close" disabled={!p} loading={state === 'asked'} onClick={() => void close()}>Close it</GlassButton>
          </footer>
        )}
      </div>
    </GlassModal>
  );
};
/** The mark beside a program that does not answer. */
export const Stuck: React.FC = () => <mark className="pc-stuck">Not responding</mark>;
