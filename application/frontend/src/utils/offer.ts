/** Something arrived that belongs to no page yet: files or a link let go or pasted anywhere, files sent from Explorer. What to do
 *  with it is asked in one place (`components/DropAnywhere.tsx`). */
import type { Thing } from './given';

export type Got = { files: File[] } | { things: Thing[] } | { link: string } | { text: string };
let hear: ((g: Got) => void) | null = null, early: Got | null = null;

export function offer(g: Got): void {
  if (hear) hear(g);
  else early = g;
}
export function onOffer(f: (g: Got) => void): () => void {
  hear = f;
  if (early) f(early);
  early = null;
  return () => {
    if (hear === f) hear = null;
  };
}
