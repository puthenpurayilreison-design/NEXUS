/**
 * The computer around the window. The engine tells what happens there (`nexus:around`): the keys that open NEXUS were pressed,
 * files were sent to it from Explorer, everything is finished, a game began. When the window comes back, what was copied
 * meanwhile in another program is offered: a link, files, a picture, never the words of a text.
 */
import { useEffect, useRef } from 'react';
import { nexusRpc } from '../api/client';
import { isDialogOpen } from '../components/GlassUI';
import { island } from '../island';
import { tellPower } from '../state/power';
import type { ModuleId } from '../types/nexus';
import { onCopied } from './copied';
import type { OnDisk, Thing } from './given';
import { handOff } from './handoff';
import { offer } from './offer';
import { onPhone } from './phone';
import { detectMediaPlatform } from './platformDetect';

type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;
interface Copied { seq: number; kind: 'link' | 'files' | 'picture' | null; link: string | null; names: string[] }
const quiet = () => undefined;
const said = (e: unknown, or: string): string => (e instanceof Error ? e.message : or);

/* ---- what was copied elsewhere ------------------------------------------------- */

/** The number of the last copy that was looked at: nothing is offered twice. */
let seen = 0, lastLink = '';
/** Something copied inside NEXUS is no news. */
const mine = () => window.setTimeout(() => void nexusRpc<Copied | null>('clipboard_look', { since: 0, asked: true }).then((c) => { if (c) seen = c.seq; }, quiet), 120);

async function look(first: boolean, go: (m: ModuleId) => void, notify: Notify): Promise<void> {
  const c = await nexusRpc<Copied | null>('clipboard_look', { since: seen });
  if (!c || c.seq === seen) return;
  seen = c.seq;
  // At the start only a link: it is why somebody opens NEXUS; files and pictures may be from this morning.
  if (!c.kind || (first && c.kind !== 'link') || isDialogOpen()) return;
  if (c.kind === 'link' && c.link) {
    if (c.link === lastLink) return;
    const link = (lastLink = c.link), film = detectMediaPlatform(link), to: ModuleId = film ? 'media' : 'downloads';
    const open = () => offer({ link });
    island.alert({ id: 'copied-elsewhere', kind: 'pasteboard', title: film ? `You copied a link of ${film}` : 'You copied a link', text: new URL(link).hostname.replace(/^www\./, ''), ttl: 9000, open, actions: [{ label: film ? 'Save it' : 'Download', run: () => { handOff({ module: to, url: link }); go(to); } }, { label: 'More', run: open }] });
    return;
  }
  const things = async (): Promise<Thing[]> => {
    if (c.kind === 'files') return (await nexusRpc<{ things: Thing[] }>('clipboard_files')).things;
    const p = await nexusRpc<OnDisk & { size: number }>('clipboard_picture');
    return [{ ...p, folder: false, files: 1, more: false }];
  };
  const open = () => void things().then((t) => (t.length ? offer({ things: t }) : notify('What you copied is not there any more.', 'info')), (e) => notify(said(e, 'It could not be read.'), 'error'));
  const n = c.names.length;
  island.alert({ id: 'copied-elsewhere', kind: 'pasteboard', title: c.kind === 'picture' ? 'You copied a picture' : `You copied ${n === 1 ? 'a file' : `${n} files`}`, text: c.kind === 'files' ? c.names.slice(0, 2).join(', ') : undefined, ttl: 8000, open, actions: [{ label: 'Do something with it', run: open }] });
}

/* ---- what the page keeps by itself, for a copy of NEXUS ------------------------- */

const KEEPS = /^nexus[.\-:]/;
function memory(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of Object.keys(localStorage).filter((k) => KEEPS.test(k)).sort()) out[k] = localStorage.getItem(k) ?? '';
  return out;
}
let told = '';
function tellMemory(): void {
  try {
    const now = memory(), text = JSON.stringify(now);
    if (text === told) return;
    told = text;
    void nexusRpc('page_memory', { memory: now }).catch(quiet);
  } catch {
    /* a window without a memory of its own */
  }
}
/** After a copy was put back, once: the page remembers what it remembered then. */
async function memoryBack(): Promise<void> {
  const { memory: was } = await nexusRpc<{ memory: Record<string, string> | null }>('page_memory_back');
  if (!was) return;
  for (const k of Object.keys(localStorage)) if (KEEPS.test(k)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(was)) if (KEEPS.test(k) && typeof v === 'string') localStorage.setItem(k, v);
  window.location.reload();
}

export function useAround({ offers, search, go, notify }: { offers: boolean; search: { open: boolean; set: (on: boolean) => void }; go: (m: ModuleId) => void; notify: Notify }): void {
  const now = useRef({ offers, search, go, notify });
  now.current = { offers, search, go, notify };

  useEffect(() => {
    if (onPhone) return undefined;
    const take = () => void nexusRpc<{ things: Thing[] }>('given_take').then((r) => r.things.length && offer({ things: r.things }), quiet);
    take(); // NEXUS may have been opened by them
    const heard = (ev: Event) => {
      const d = (ev as CustomEvent).detail, { search: s, notify: say } = now.current;
      if (d.event === 'given') take();
      else if (d.event === 'power') tellPower(d.power?.then === 'nothing' ? null : d.power);
      else if (d.event === 'power_failed') say(d.said, 'error');
      else if (d.event === 'called') {
        // The same keys bring it and send it away.
        if (d.front && s.open) {
          s.set(false);
          void nexusRpc('window_act', { what: 'minimize' }).catch(quiet);
        } else if (!isDialogOpen()) s.set(true);
      } else if (d.event === 'downloads_wait') say(`${d.n === 1 ? 'The download waits' : `${d.n} downloads wait`} until your game is over.`, 'info');
      else if (d.event === 'downloads_go') say(`${d.n === 1 ? 'The download goes' : `${d.n} downloads go`} on.`, 'info');
    };
    window.addEventListener('nexus:around', heard);
    return () => window.removeEventListener('nexus:around', heard);
  }, []);

  useEffect(() => {
    if (onPhone || !offers) return undefined;
    let wait = 0, first = true;
    const back = () => {
      if (document.visibilityState === 'hidden') return;
      window.clearTimeout(wait);
      wait = window.setTimeout(() => {
        void look(first, now.current.go, now.current.notify).catch(quiet);
        first = false;
      }, first ? 1800 : 250);
    };
    back();
    const off = onCopied(mine);
    window.addEventListener('focus', back);
    document.addEventListener('copy', mine);
    document.addEventListener('cut', mine);
    return () => {
      window.clearTimeout(wait);
      off();
      window.removeEventListener('focus', back);
      document.removeEventListener('copy', mine);
      document.removeEventListener('cut', mine);
    };
  }, [offers]);

  useEffect(() => {
    if (onPhone) return undefined;
    void memoryBack().catch(quiet);
    const hidden = () => document.visibilityState === 'hidden' && tellMemory();
    const start = window.setTimeout(tellMemory, 20_000), often = window.setInterval(tellMemory, 600_000);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      window.clearTimeout(start);
      window.clearInterval(often);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);
}
