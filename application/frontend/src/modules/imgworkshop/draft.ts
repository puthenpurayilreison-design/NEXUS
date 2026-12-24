/** Poster Studio: the poster waits, with its pictures, while another tool is open and after NEXUS was closed. It stays inside NEXUS, on this computer. */
export interface Draft { state: string; id: string; w: number; h: number; pictures: { url: string; blob: Blob }[] }
const open = (): Promise<IDBDatabase> => new Promise((ok, no) => {
  const r = indexedDB.open('nexus-poster', 1);
  r.onupgradeneeded = () => { r.result.createObjectStore('draft'); };
  r.onsuccess = () => ok(r.result);
  r.onerror = () => no(r.error);
});
const run = async <T,>(mode: IDBTransactionMode, ask: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> => {
  try {
    const db = await open();
    try {
      return await new Promise<T>((ok, no) => { const t = db.transaction('draft', mode), r = ask(t.objectStore('draft')); t.oncomplete = () => ok(r.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error); });
    } finally { db.close(); }
  } catch { return undefined; } // no room, or a private window: the poster is simply not kept
};
export const keep = (d: Draft): Promise<unknown> => run('readwrite', (s) => s.put(d, 'last'));
export const last = (): Promise<Draft | undefined> => run('readonly', (s) => s.get('last') as IDBRequest<Draft | undefined>);
