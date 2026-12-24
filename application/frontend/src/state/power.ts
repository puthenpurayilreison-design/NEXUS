/** What happens to the computer when everything is finished: asked for once, here or in the search, and told by the engine. */
import { useSyncExternalStore } from 'react';
import { nexusRpc } from '../api/client';

export type Then = 'nothing' | 'sleep' | 'hibernate' | 'off';
export interface Power {
  then: Then;
  /** working: something still runs. held: finished, and somebody is using the computer. soon: the minute runs. */
  phase: 'idle' | 'working' | 'held' | 'soon';
  /** When it happens, on the clock of this page. */
  until: number | null;
  span: number;
}
interface Told { then: Then; phase: Power['phase']; left: number | null; span: number }

const NONE: Power = { then: 'nothing', phase: 'idle', until: null, span: 60_000 };
let now = NONE, can: Then[] | null = null;
const readers = new Set<() => void>();
const say = () => readers.forEach((r) => r());

/** From an event, or from the answer to "what is going on", which says nothing when nobody asked for anything. */
export function tellPower(t: Told | null | undefined): void {
  const next: Power = t ? { then: t.then, phase: t.phase, until: t.left === null ? null : Date.now() + t.left, span: t.span } : NONE;
  // Two readings of the same minute differ by a few milliseconds: that is no news.
  if (next.then === now.then && next.phase === now.phase && Math.abs((next.until ?? 0) - (now.until ?? 0)) < 1500) return;
  now = next;
  say();
}
const subscribe = (f: () => void) => {
  readers.add(f);
  return () => void readers.delete(f);
};
export const usePower = (): Power => useSyncExternalStore(subscribe, () => now);

/** What this computer can do. Asked for once, when somebody opens the menu. */
export async function abilities(): Promise<Then[]> {
  can ??= (await nexusRpc<{ can: Then[] }>('power_state')).can;
  return can;
}
export const after = async (then: Then): Promise<void> => tellPower(await nexusRpc<Told>('power_after', { then }));
export const atOnce = async (): Promise<void> => tellPower(await nexusRpc<Told>('power_now'));

export const WHAT: Record<Then, { will: string; when: string; does: string }> = {
  nothing: { will: 'Stay on', when: 'Stays on', does: 'stays on' },
  sleep: { will: 'Sleep', when: 'Sleeps when everything is finished', does: 'goes to sleep' },
  hibernate: { will: 'Hibernate', when: 'Hibernates when everything is finished', does: 'hibernates' },
  off: { will: 'Turn off', when: 'Turns off when everything is finished', does: 'turns off' },
};
