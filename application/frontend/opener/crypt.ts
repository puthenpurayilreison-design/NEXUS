/**
 * What a locked file holds (nexus-core/src/security.rs), opened part by part: the whole never lies in memory at once.
 * Used by the page inside a file locked with "Opens anywhere" (main.ts) and by the page a link leads to (link.ts).
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { argon2id, createSHA256 } from 'hash-wasm';
import { words } from './words';

const HEADER = 52, PART = 1 << 20;
/** Where the locked bytes come from: this page, a file, or a line that still brings them. */
export interface Source { size: number; slice(from: number, to: number): Promise<Uint8Array<ArrayBuffer>> }
export interface About { name: string; kind: string; size: number; files: number }
export class Wrong extends Error {}

const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);
export const needsKey = async (s: Source): Promise<boolean> => (await s.slice(0, 21))[20] === 1;

export async function open(source: Source, password: string, key: File | null, on: (share: number) => void): Promise<{ about: About; data: Blob }> {
  const broken = () => new Error(words('This file is damaged or cut short. It was not opened.', 'Questo file è rovinato o manca un pezzo. Non è stato aperto.'));
  if (source.size < HEADER + 20) throw broken();
  const head = await source.slice(0, HEADER);
  if (new TextDecoder().decode(head.subarray(0, 6)) !== 'NXSAFE') throw broken();
  const memory = u32(head, 8), passes = u32(head, 12), lanes = u32(head, 16);
  if (memory > 1 << 21 || passes > 16 || lanes < 1 || lanes > 16) throw new Error(words('This file asks for an unsafe amount of work.', 'Questo file chiede troppo lavoro: non è sicuro.'));
  let secret: Uint8Array | undefined;
  if (head[20] === 1) {
    if (!key) throw new Error(words('Choose the key file too.', 'Scegli anche il file chiave.'));
    const h = await createSHA256();
    h.init();
    for (let i = 0; i < key.size; i += PART) h.update(new Uint8Array(await key.slice(i, i + PART).arrayBuffer()));
    secret = h.digest('binary');
  }
  const first = await source.slice(HEADER, HEADER + 4), length = u32(first, 0);
  if (length < 16 || length > PART + 16) throw broken();
  const k = await argon2id({ password: new TextEncoder().encode(password), salt: head.slice(21, 37), secret, parallelism: lanes, iterations: passes, memorySize: memory, hashLength: 32, outputType: 'binary' });
  const unlock = (n: number, kind: number, sealed: Uint8Array): Uint8Array<ArrayBuffer> | null => {
    const nonce = new Uint8Array(24);
    nonce.set(head.subarray(37, 52));
    new DataView(nonce.buffer).setBigUint64(15, BigInt(n), false);
    nonce[23] = kind;
    try { return xchacha20poly1305(k, nonce, head).decrypt(sealed) as Uint8Array<ArrayBuffer>; } catch { return null; }
  };
  const words0 = unlock(0, 2, await source.slice(HEADER + 4, HEADER + 4 + length));
  if (!words0) throw new Wrong(key ? words('Wrong password or key file.', 'Password o file chiave sbagliati.') : words('Wrong password.', 'Password sbagliata.'));
  const about = JSON.parse(new TextDecoder().decode(words0)) as About;
  // Kept in pieces of some megabytes: the browser puts large ones on the disk by itself.
  const whole: Blob[] = [];
  let some: Uint8Array<ArrayBuffer>[] = [], held = 0;
  const keep = () => { if (some.length) whole.push(new Blob(some)); some = []; held = 0; };
  for (let at = HEADER + 4 + length, n = 1; ; n += 1) {
    if (at + 4 > source.size) throw broken();
    const len = u32(await source.slice(at, at + 4), 0), end = at + 4 + len;
    if (len < 16 || len > PART + 16 || end > source.size) throw broken();
    // The last part says that it is the last one: nothing can be cut off unseen.
    const last = end === source.size, part = unlock(n, last ? 1 : 0, await source.slice(at + 4, end));
    if (!part) throw new Error(words('This file was changed after it was locked. It was not opened.', 'Questo file è stato modificato dopo la chiusura. Non è stato aperto.'));
    some.push(part);
    held += part.length;
    if (held > 1 << 24) keep();
    on(end / source.size);
    if (last) break;
    if (n % 8 === 0) await new Promise((r) => setTimeout(r));
    at = end;
  }
  k.fill(0);
  keep();
  return { about, data: new Blob(whole) };
}
