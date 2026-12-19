import { useEffect, useRef } from 'react';
import type { ModuleId } from '../types/nexus';

/**
 * Passes files or a link from one page to another inside the window, so a file
 * dropped on Home is already loaded when the Converter opens.
 */
export interface Handoff {
  module: ModuleId;
  files?: File[];
  transfer?: {path:string; name:string; size:number|null};
  url?: string;
  /** Text to start from (a question for Agent AI › Nexus Workflow). */
  text?: string;
  /** What to do with it, when the page offers more than one thing. */
  intent?: string;
}

let pending: (Handoff & { at: number }) | null = null;
const waiting = new Set<() => void>();

export function handOff(h: Handoff): void {
  pending = { ...h, at: Date.now() };
  waiting.forEach((w) => w());
}

/** Delivers what was handed to `module`, now or when it arrives. Once only. */
export function useHandoff(module: ModuleId, receive: (h: Handoff) => void): void {
  const ref = useRef(receive);
  ref.current = receive;
  useEffect(() => {
    const take = () => {
      if (!pending || pending.module !== module) return;
      const h = pending;
      pending = null;
      // Something left over from a page that never opened is not a request.
      if (Date.now() - h.at < 30_000) ref.current(h);
    };
    take();
    waiting.add(take);
    return () => {
      waiting.delete(take);
    };
  }, [module]);
}

/** Only preselect the file; starting a transfer always requires Create link. */
export function offerTransfer(path:string,name:string,size:number|null){
  handOff({module:'transfers',transfer:{path,name,size}});location.hash='transfers';
}
