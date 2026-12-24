/**
 * The last reading of this computer, for Home and for the padlock in the sidebar. It comes every two seconds. Kept here
 * and not in the page: whoever shows a part of it is drawn again only when that part says something else.
 */
import { useRef, useSyncExternalStore } from 'react';
import type { DashboardOverview } from '../types/nexus';

interface Told {
  reading: DashboardOverview | null;
  /** Why there is none yet. */
  wrong: string | null;
}
let told: Told = { reading: null, wrong: null };
const ears = new Set<() => void>();
const listen = (f: () => void): (() => void) => {
  ears.add(f);
  return () => void ears.delete(f);
};

export const lastOverview = (): DashboardOverview | null => told.reading;
export function tellOverview(next: Partial<Told>): void {
  told = { ...told, ...next };
  ears.forEach((f) => f());
}
/** Each reading as it comes, once, for what is not a picture. */
export function onOverview(f: (o: DashboardOverview) => void): () => void {
  let was = told.reading;
  return listen(() => {
    if (!told.reading || told.reading === was) return;
    was = told.reading;
    f(was);
  });
}

/** The whole reading, for who shows something that is new every time. */
export function useReading(): DashboardOverview | null {
  return useSyncExternalStore(listen, lastOverview, lastOverview);
}
/** One part of the reading. The same value as before while it says the same, also if the engine sent it anew. */
export function useOverview<T>(pick: (o: DashboardOverview | null, wrong: string | null) => T): T {
  const kept = useRef<{ from: Told; text: string; value: T } | null>(null);
  const read = (): T => {
    const k = kept.current;
    if (k?.from === told) return k.value;
    const value = pick(told.reading, told.wrong), text = typeof value === 'object' && value ? JSON.stringify(value) : String(value);
    if (k && k.text === text) {
      kept.current = { ...k, from: told };
      return k.value;
    }
    kept.current = { from: told, text, value };
    return value;
  };
  return useSyncExternalStore(listen, read, read);
}
