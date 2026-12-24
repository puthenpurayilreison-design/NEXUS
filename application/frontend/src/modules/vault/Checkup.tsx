/** Private Vault: what is worth changing. Everything is counted here on the computer; only the look into the list of known leaks asks somebody else, and only when it is pressed. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CalendarClock, Copy, ShieldAlert, ShieldCheck, ShieldPlus, Siren, type LucideIcon } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { LANG } from '../../utils/lang';
import type { VaultItem } from '../../types/nexus';
import { has, sinceOf, strengthOf, toChange, type Health, type Trouble } from './model';

interface Look { running: boolean; total: number; done: number; found: number; error: string | null; at: string | null }
const KINDS: { id: Trouble; label: string; icon: LucideIcon; bad: boolean }[] = [
  { id: 'leaked', label: 'In known leaks', icon: Siren, bad: true },
  { id: 'weak', label: 'Easy to guess', icon: ShieldAlert, bad: true },
  { id: 'shared', label: 'Used twice', icon: Copy, bad: true },
  { id: 'old', label: 'Older than two years', icon: CalendarClock, bad: false },
  { id: 'bare', label: 'Could have a code', icon: ShieldPlus, bad: false },
];
export const day = (iso: string): string => new Date(iso).toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' });

/** One line that says why an entry is on the list. */
export function whyOf(i: VaultItem, h: Health, show: Trouble | null): string {
  const l = h.leaked.get(i.id), s = h.shared.get(i.id), say: Record<Trouble, string> = {
    leaked: l ? `In known leaks ${l === 1 ? 'once' : `${l.toLocaleString(LANG)} times`}` : '',
    weak: h.weak.has(i.id) ? strengthOf(i.data.password).label : '',
    shared: s ? (s.length === 1 ? `Same as ${s[0]}` : `Same as ${s.length} others`) : '',
    old: h.old.has(i.id) ? `Since ${day(sinceOf(i))}` : '',
    bare: h.bare.has(i.id) ? 'The site can ask for a code, too' : '',
  };
  return show ? say[show] : [say.leaked, say.weak, say.shared].filter(Boolean).join(', ');
}

export const Checkup: React.FC<{ health: Health; show: Trouble | null; onShow: (t: Trouble | null) => void; notify: Notify; onChanged: () => Promise<void> }> = ({ health, show, onShow, notify, onChanged }) => {
  const [look, setLook] = useState<Look | null>(null), changed = useRef(onChanged);
  changed.current = onChanged;
  const count = (t: Trouble) => health[t].size, bad = health.all - health.good;
  const follow = useCallback(async (first: boolean) => {
    const l = await nexusRpc<Look>('vault_leaks_status').catch(() => null);
    setLook(l);
    if (l && !l.running && !first) {
      await changed.current();
      if (l.error) notify(l.error, 'error');
      else if (l.done === l.total) notify(l.found ? `${l.found === 1 ? 'One password is' : `${l.found} passwords are`} in known leaks. Change ${l.found === 1 ? 'it' : 'them'} first.` : 'None of your passwords is in the known leaks.', l.found ? 'info' : 'success');
    }
  }, [notify]);
  useEffect(() => void follow(true), [follow]);
  useEffect(() => {
    if (!look?.running) return undefined;
    const t = window.setInterval(() => void follow(false), 500);
    return () => window.clearInterval(t);
  }, [look?.running, follow]);
  const start = () => void nexusRpc<Look>('vault_leaks_start').then(setLook, (e: unknown) => notify(said(e, 'It could not begin.'), 'error'));
  return (
    <section className="vk" data-testid="vault-checkup">
      <header>
        <svg className="vk-ring" viewBox="0 0 54 54" data-bad={bad > 0 || undefined} role="img" aria-label={`${health.good} of ${health.all} passwords have nothing to change`}><circle cx="27" cy="27" r="23" /><circle cx="27" cy="27" r="23" pathLength="1" style={{ strokeDashoffset: health.all ? 1 - health.good / health.all : 0 }} /><g transform="translate(17 17)">{bad ? <ShieldAlert size={20} /> : <ShieldCheck size={20} />}</g></svg>
        <div><strong>{health.all === 0 ? 'No passwords yet' : bad === 0 ? 'Nothing to change' : `${bad} of ${health.all} to change`}</strong><small>{health.asked ? `Looked for in known leaks on ${day(health.asked)}` : 'Not looked for in known leaks yet'}</small></div>
      </header>
      <div className="vk-kinds" role="group" aria-label="What to show">
        {KINDS.filter((k) => count(k.id) > 0).map((k) => <button key={k.id} type="button" aria-pressed={show === k.id} data-bad={k.bad || undefined} data-testid={`vault-check-${k.id}`} onClick={() => onShow(show === k.id ? null : k.id)}><k.icon size={15} /><span>{k.label}</span><em>{count(k.id)}</em></button>)}
      </div>
      {look?.running ? (
        <div className="vk-look" role="status"><span>{look.done} of {look.total}{look.found ? `, ${look.found} found` : ''}</span><i className="vk-line"><i style={{ transform: `scaleX(${look.total ? look.done / look.total : 0})` }} /></i><GlassButton size="sm" onClick={() => void nexusRpc<Look>('vault_leaks_stop').then(setLook, () => undefined)}>Stop</GlassButton></div>
      ) : health.all > 0 && (
        <div className="vk-ask"><GlassButton size="sm" testId="vault-leaks" onClick={start}><Siren className="w-4 h-4" /> Look in known leaks</GlassButton><small>Asks haveibeenpwned.com with the first five letters of a fingerprint of each password. The password itself never leaves.</small></div>
      )}
    </section>
  );
};
export { has, toChange };
