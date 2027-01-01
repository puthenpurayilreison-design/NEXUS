/** Private Vault › FILES: what is kept, the way in (piece by piece, in memory) and the pictures out of it. */
import { useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';
import type { Incoming } from '../files/bench';

export interface About { title: string; name: string; note: string; favorite: boolean }
export interface KeptItem { id: string; path: string; bytes: number; picture: boolean }
export interface Thing { id: string; about: About; items: KeptItem[]; created_at: string; updated_at: string }
export const noAbout = (): About => ({ title: '', name: '', note: '', favorite: false });
export const shortOf = (path: string): string => path.split('/').pop() || path;
export const sizeOf = (t: Thing): number => t.items.reduce((n, i) => n + i.bytes, 0);
/** The folder everything in it lies in, if it came as one. */
export const folderOf = (t: Thing): string | null => { const top = t.items[0]?.path.split('/'); return top && top.length > 1 && t.items.every((i) => i.path.startsWith(`${top[0]}/`)) ? top[0] : null; };
export const isLocked = (e: unknown): boolean => Boolean((e as { code?: string })?.code?.toLowerCase().includes('lock')) || (e instanceof Error && /vault is locked/i.test(e.message));

const b64 = (b: Blob): Promise<string> => new Promise((ok, no) => {
  const r = new FileReader();
  r.onload = () => { const s = String(r.result); ok(s.slice(s.indexOf(',') + 1)); };
  r.onerror = () => no(new Error('This file could not be read.'));
  r.readAsDataURL(b);
});

/** One file into the vault. It is never written anywhere in clear on its way. */
export async function putFile(id: string, f: Incoming, told: (bytes: number) => void, stop: AbortSignal): Promise<Thing> {
  const { item, piece } = await nexusRpc<{ item: string; piece: number }>('vault_files_begin', { id, path: f.rel, size: f.file.size });
  try {
    for (let at = 0; ; at += piece) {
      if (stop.aborted) throw new DOMException('Stopped', 'AbortError');
      const part = f.file.slice(at, at + piece), last = at + piece >= f.file.size;
      const r = await nexusRpc<{ thing: Thing | null }>('vault_files_piece', { item, last, data_b64: part.size ? await b64(part) : '' });
      told(part.size);
      if (last) return r.thing!;
    }
  } catch (e) {
    void nexusRpc('vault_files_stop', { item }).catch(() => undefined);
    throw e;
  }
}

/** A picture, opened in memory for as long as it is on the screen. */
export function useKeptPicture(id: string, item: string | undefined, small: boolean, on = true): { url: string | null; wrong: boolean } {
  const [s, set] = useState<{ url: string | null; wrong: boolean }>({ url: null, wrong: false });
  useEffect(() => {
    set({ url: null, wrong: false });
    if (!item || !on) return undefined;
    let off = false, url = '';
    nexusRpc<{ mime: string; data_b64: string }>('vault_files_picture', { id, item, small })
      .then((r) => {
        if (off) return;
        url = URL.createObjectURL(new Blob([Uint8Array.from(atob(r.data_b64), (c) => c.charCodeAt(0))], { type: r.mime }));
        set({ url, wrong: false });
      })
      .catch(() => !off && set({ url: null, wrong: true }));
    return () => { off = true; if (url) URL.revokeObjectURL(url); };
  }, [id, item, small, on]);
  return s;
}
