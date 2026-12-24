/** Beside the bell while something runs: what the computer does when everything is finished. Asked for this time only. */
import React, { useEffect, useState } from 'react';
import { Check, Moon, Power as PowerIcon, Snowflake, Sun } from 'lucide-react';
import { island } from '../island';
import { useActivity } from '../state/activity';
import { abilities, after, atOnce, usePower, WHAT, type Then } from '../state/power';
import { chime } from '../state/focus';
import { ActionMenu } from './ActionMenu';

type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
const ICON = { nothing: Sun, sleep: Moon, hibernate: Snowflake, off: PowerIcon };
const said = (e: unknown): string => (e instanceof Error ? e.message : 'That did not work.');

/** One line for each thing this computer can do, the chosen one with its check. */
export function useWhenDone(notify: Notify) {
  const power = usePower(), [can, setCan] = useState<Then[]>([]);
  useEffect(() => void abilities().then(setCan, () => undefined), []);
  const ask = (then: Then) => after(then).then(() => then !== 'nothing' && notify(`The computer ${WHAT[then].does} when everything is finished, a minute after the last thing.`, 'info'), (e) => notify(said(e), 'error'));
  return { power, can, ask };
}

export const WhenDone: React.FC<{ on: boolean; notify: Notify }> = ({ on, notify }) => {
  const { items } = useActivity(), { power, can, ask } = useWhenDone(notify);
  // The last thing may end while somebody is choosing: the menu stays, and the choice still holds.
  const [open, setOpen] = useState(false), [asking, setAsking] = useState(false);
  const { then, phase, until, span } = power, armed = then !== 'nothing';

  // The last minute, and the question when somebody is still here, stand in the island until there is an answer.
  useEffect(() => {
    if (!armed || (phase !== 'held' && phase !== 'soon')) {
      island.dismiss('power:now');
      island.end('power');
      return;
    }
    const answer = (f: () => Promise<void>) => () => void f().catch((e) => notify(said(e), 'error'));
    const actions = [{ label: 'Not now', run: answer(() => after('nothing')) }, { label: WHAT[then].will, danger: then === 'off', run: answer(atOnce) }];
    const soon = phase === 'soon' && until !== null, title = soon ? `The computer ${WHAT[then].does}` : 'Everything is finished', text = soon ? 'Everything is finished' : `The computer ${WHAT[then].does} when you leave it`;
    const time = soon ? { until: until!, span } : {}, kind = then === 'off' ? 'power.off' : 'power';
    island.update({ id: 'power', kind, title, text, actions, ...time });
    island.alert({ id: 'power:now', kind, title, text, actions, ...time, ttl: soon ? Math.max(1200, until! - Date.now()) : 12_000 });
    if (soon) chime();
    if (!on) notify(`${text}. ${title}${soon ? ' in one minute' : ''}.`, 'info');
  }, [armed, then, phase, until, span, on, notify]);

  if (!can.length || !(armed || items.length || open || asking)) return null;
  const Icon = ICON[armed ? then : 'sleep'];
  return (
    <span className="nx-when" data-on={armed || undefined}>
      <ActionMenu
        label={armed ? WHAT[then].when : 'When everything is finished'}
        title="When everything is finished"
        testId="when-done"
        icon={<Icon className="w-4 h-4" />}
        onOpen={setOpen}
        actions={(['nothing', ...can] as Then[]).map((t) => ({ id: t, label: WHAT[t].will, icon: t === then ? Check : ICON[t], on: t === then, run: () => { setAsking(true); void ask(t).finally(() => setAsking(false)); } }))}
      />
    </span>
  );
};
