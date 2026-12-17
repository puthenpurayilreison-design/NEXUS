/** PC Analyzer, Startup: the programs that start with the computer, switch them off or on. */
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Lock, RefreshCw, SquareArrowOutUpRight } from 'lucide-react';
import type { StartupAppEntry } from '../../types/nexus';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { programName } from '../../utils/hardware';
import { said, type Notify } from '../files/JobList';

/** A steady colour for each program, so it is found again at a glance. */
const hue = (name: string) => [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

const Entry: React.FC<{ e: StartupAppEntry; busy: boolean; onSwitch: (e: StartupAppEntry) => void }> = ({ e, busy, onSwitch }) => (
  <li data-off={!e.enabled} data-testid={`startup-${e.id}`}>
    <span className="pc-app" style={{ ['--h' as string]: hue(e.name) }} aria-hidden="true">
      {e.name.trim().charAt(0).toUpperCase() || '?'}
    </span>
    <span className="pc-app-words">
      <strong>{programName(e.name)}</strong>
      <small title={e.command}>{e.missing ? 'Its program is not there any more. You can switch it off.' : e.command}</small>
    </span>
    {e.user_modifiable ? (
      <button type="button" role="switch" aria-checked={e.enabled} aria-label={`Start ${e.name} with the computer`} className="nx-switch" disabled={busy} onClick={() => onSwitch(e)}>
        <span />
      </button>
    ) : (
      <span className="pc-fixed">
        <Lock className="w-3.5 h-3.5" />
        {e.enabled ? 'On' : 'Off'}
      </span>
    )}
  </li>
);

export const Startup: React.FC<{ notify: Notify; windows: boolean }> = ({ notify, windows }) => {
  const [list, setList] = useState<StartupAppEntry[] | null>(null);
  const [wrong, setWrong] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setList(await nexusRpc<StartupAppEntry[]>('analyzer_startup_apps'));
      setWrong(null);
    } catch (e: unknown) {
      setWrong(said(e, 'The list could not be read.'));
    }
  }, []);
  useEffect(() => {
    void load();
    // Back from the Task Manager, the list shows what was changed there.
    const back = () => void load();
    window.addEventListener('focus', back);
    return () => window.removeEventListener('focus', back);
  }, [load]);

  const flip = async (e: StartupAppEntry) => {
    setBusy(e.id);
    try {
      await nexusRpc('analyzer_toggle_startup', { id: e.id, enabled: !e.enabled, confirmed: true });
      await load();
    } catch (err: unknown) {
      notify(said(err, 'The change was not accepted.'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const [mine, shared] = useMemo(() => {
    const sorted = [...(list ?? [])].sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.name.localeCompare(b.name));
    return [sorted.filter((e) => e.user_modifiable), sorted.filter((e) => !e.user_modifiable)];
  }, [list]);
  const on = (list ?? []).filter((e) => e.enabled).length;

  if (wrong) {
    return (
      <div className="nx-card md-empty">
        <h3>The list could not be read</h3>
        <p>{wrong}</p>
        <GlassButton variant="secondary" onClick={() => void load()} icon={<RefreshCw className="w-4 h-4" />}>
          Try again
        </GlassButton>
      </div>
    );
  }
  if (!list) return <div className="nx-card pc-waiting" aria-busy="true" />;
  return (
    <div className="pc-startup" data-testid="analyzer-startup">
      <div className="pc-bar">
        <p>
          <strong>{on === 0 ? 'Nothing starts' : on === 1 ? '1 program starts' : `${on} programs start`}</strong> with the computer
          {list.length > on ? `, ${list.length - on} ${list.length - on === 1 ? 'is' : 'are'} switched off` : ''}. Switching one off does not remove it.
        </p>
      </div>
      {mine.length > 0 && (
        <section className="nx-card pc-apps" aria-label="For you">
          <h3>For you</h3>
          <ul>
            {mine.map((e) => (
              <Entry key={e.id} e={e} busy={busy !== null} onSwitch={(x) => void flip(x)} />
            ))}
          </ul>
        </section>
      )}
      {shared.length > 0 && (
        <section className="nx-card pc-apps" aria-label="For everyone on this computer">
          <h3>
            For everyone on this computer
            {windows && (
              <button
                type="button"
                className="home-more"
                data-testid="analyzer-open-taskmgr"
                onClick={() => void nexusRpc('analyzer_open_task_manager').catch((e: unknown) => notify(said(e, 'The Task Manager did not open.'), 'error'))}
              >
                Change in the Task Manager
                <SquareArrowOutUpRight className="w-3.5 h-3.5" />
              </button>
            )}
          </h3>
          <ul>
            {shared.map((e) => (
              <Entry key={e.id} e={e} busy onSwitch={() => undefined} />
            ))}
          </ul>
        </section>
      )}
      {list.length === 0 && (
        <div className="nx-card md-empty">
          <h3>Nothing starts by itself</h3>
          <p>Programs that want to start with the computer will appear here, each with a switch.</p>
        </div>
      )}
    </div>
  );
};
