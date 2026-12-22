/**
 * The sea details: a compass while something is looked for, water that rises while something is made, a
 * small boat on the way there, a flag where it lands. They only draw what is really going on, and can be
 * turned off in Settings, Appearance. An own drawing of NEXUS, made of simple shapes.
 */
import { useSyncExternalStore } from 'react';

const KEY = 'nexus.sea';
const read = (): boolean => {
  try {
    return localStorage.getItem(KEY) !== 'off';
  } catch {
    return true;
  }
};
let on = read();
const all = new Set<() => void>();
const show = (): void => void (document.documentElement.dataset.sea = on ? 'on' : 'off');
show();
export function setSea(next: boolean): void {
  on = next;
  try {
    localStorage.setItem(KEY, next ? 'on' : 'off');
  } catch {
    // It counts until the window closes.
  }
  show();
  all.forEach((f) => f());
}
export const useSea = (): boolean => useSyncExternalStore((f) => (all.add(f), () => all.delete(f)), () => on);
