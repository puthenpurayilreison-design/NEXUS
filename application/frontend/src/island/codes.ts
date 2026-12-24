/** A code or a mail that arrives, told wherever one is: in the island with "Copy", and by the system when NEXUS is behind another window. */
import { useEffect, useRef } from 'react';
import type { ModuleId, TempMailMessageSummary } from '../types/nexus';
import { tellSystem } from '../utils/system';
import { island } from './index';

interface Rules {
  /** Messages are shown at all. */
  on: boolean;
  /** The island is there; without it the old small notes speak. */
  live: boolean;
  /** A code is copied by itself. */
  copyIt: boolean;
  system: boolean;
  page: ModuleId;
  copy: (text: string, label: string, then?: { label: string; run: () => void }, quiet?: boolean) => Promise<boolean>;
  notify: (m: string, tone?: 'success' | 'error' | 'info') => void;
  open: (m: ModuleId, id?: string) => void;
}
interface News { id: string; code: string | null; link: boolean; from: string; what: string; module: ModuleId; kind: 'mail' | 'sms'; ref?: string }

export function useCodes(rules: Rules): void {
  const now = useRef(rules);
  now.current = rules;
  useEffect(() => {
    const told = new Set<string>();
    const arrived = async (n: News) => {
      const r = now.current;
      if (told.has(n.id)) return;
      told.add(n.id);
      const open = () => now.current.open(n.module, n.ref), word = n.kind === 'mail' ? 'mail' : 'message', away = document.hidden || !document.hasFocus();
      const mine = n.code && r.copyIt ? await r.copy(n.code, 'Code', undefined, true) : false;
      if (!r.on) return;
      const say = [n.from, n.what].filter(Boolean).join(': ');
      if (r.system && away) void tellSystem(n.code ? (mine ? `${n.code} is copied` : `${n.code} is your code`) : n.link ? 'Confirm your address' : `New ${word} from ${n.from}`, n.code || n.link ? say : n.what, `nx-code:${n.id}`, () => { if (n.code && !mine) void now.current.copy(n.code, 'Code'); else open(); });
      if (!r.live) return r.notify(n.code ? `${mine ? 'Copied: ' : 'Your code is '}${n.code}. ${say}` : `New ${word}: ${say}`, n.code ? 'success' : 'info');
      // The newest code takes the place of the one before: that is the one somebody is waiting for.
      if (n.code) island.alert({ id: 'code', kind: 'code', title: n.code, text: mine ? `Copied, ready to paste. ${say}` : say, ttl: 18_000, open, actions: [mine ? { label: 'Copy again', run: () => void now.current.copy(n.code!, 'Code') } : { label: 'Copy the code', run: () => void now.current.copy(n.code!, 'Code') }, { label: `Open the ${word}`, run: open }] });
      else island.alert({ id: `code:${n.id}`, kind: n.kind, title: n.link ? 'Confirm your address' : `New ${word} from ${n.from}`, text: n.link ? say : n.what, ttl: n.link ? 14_000 : 6000, open, actions: r.page === n.module ? undefined : [{ label: `Open the ${word}`, run: open }] });
      return undefined;
    };
    const mail = (ev: Event) => {
      const d = (ev as CustomEvent<{ event?: string; payload?: { messages?: TempMailMessageSummary[] } }>).detail;
      if (d?.event !== 'new_messages') return;
      // Ten at once after a long time: the newest three speak, the others are in the list.
      for (const m of (d.payload?.messages ?? []).slice(-3)) void arrived({ id: m.id, code: m.top_otp?.code ?? null, link: m.has_verification_link, from: m.from_name || m.from_address || 'Somebody', what: m.subject, module: 'tempmail', kind: 'mail', ref: `${m.mailbox_id}/${m.id}` });
    };
    const sms = (ev: Event) => {
      const d = (ev as CustomEvent<{ event?: string; payload?: { e164?: string; word?: string; found?: { id: string; code: string | null; sender: string; body: string } | null } }>).detail;
      const f = d?.event === 'code_for_you' ? d.payload?.found : null;
      if (f) void arrived({ id: f.id, code: f.code, link: false, from: d!.payload!.word || f.sender, what: f.body.length > 90 ? `${f.body.slice(0, 88)}…` : f.body, module: 'tempnumber', kind: 'sms', ref: d!.payload!.e164 });
    };
    window.addEventListener('nexus:tempmail-event', mail);
    window.addEventListener('nexus:tempnumber-event', sms);
    return () => {
      window.removeEventListener('nexus:tempmail-event', mail);
      window.removeEventListener('nexus:tempnumber-event', sms);
    };
  }, []);
}
