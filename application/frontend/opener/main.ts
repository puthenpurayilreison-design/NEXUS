/**
 * The page inside a file locked with "Opens anywhere". It is the opener and the locked content in one
 * HTML file: any browser opens it, without NEXUS and without a connection. The content is exactly
 * what a .nxsafe file holds (nexus-core/src/security.rs), written as base64 at the end of the page.
 *
 * The page may load nothing and send nothing (see the policy in page.html): what is opened stays in
 * the memory of this tab, and goes when it is locked again, closed, or left alone for ten minutes.
 *
 * Built by scripts/build-opener.mjs into nexus-core/src/security_opener.html.
 */
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { argon2id, createSHA256 } from 'hash-wasm';

const HEADER = 52, PART = 1 << 20, IDLE = 10 * 60_000;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
interface Entry { name: string; data: Blob }

let bytes: Uint8Array<ArrayBuffer> | null = null;
const urls: string[] = [];
let key: File | null = null;
let idle = 0;

function read(): Uint8Array<ArrayBuffer> {
  if (bytes) return bytes;
  const text = ($('d').textContent ?? '').trim();
  const pad = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const out = new Uint8Array((text.length / 4) * 3 - pad), step = 1 << 18;
  for (let i = 0, at = 0; i < text.length; i += step) {
    const s = atob(text.slice(i, i + step));
    for (let k = 0; k < s.length; k += 1) out[at + k] = s.charCodeAt(k);
    at += s.length;
  }
  return (bytes = out);
}
const u32 = (b: Uint8Array, at: number) => new DataView(b.buffer, b.byteOffset).getUint32(at, true);
class Wrong extends Error {}

async function open(password: string): Promise<{ about: { name: string; kind: string; size: number }; parts: Uint8Array<ArrayBuffer>[] }> {
  const b = read(), head = b.subarray(0, HEADER);
  const memory = u32(b, 8), passes = u32(b, 12), lanes = u32(b, 16);
  if (memory > 1 << 21 || passes > 16 || lanes < 1 || lanes > 16) throw new Error('This file asks for an unsafe amount of work.');
  let secret: Uint8Array | undefined;
  if (head[20] === 1) {
    if (!key) throw new Error('Choose the key file too.');
    const h = await createSHA256();
    h.init();
    for (let i = 0; i < key.size; i += PART) h.update(new Uint8Array(await key.slice(i, i + PART).arrayBuffer()));
    secret = h.digest('binary');
  }
  const k = await argon2id({ password: new TextEncoder().encode(password), salt: head.slice(21, 37), secret, parallelism: lanes, iterations: passes, memorySize: memory, hashLength: 32, outputType: 'binary' });
  const record = (at: number, n: number, kind: number): Uint8Array<ArrayBuffer> | null => {
    const nonce = new Uint8Array(24);
    nonce.set(head.subarray(37, 52));
    new DataView(nonce.buffer).setBigUint64(15, BigInt(n), false);
    nonce[23] = kind;
    try {
      return xchacha20poly1305(k, nonce, head).decrypt(b.subarray(at + 4, at + 4 + u32(b, at))) as Uint8Array<ArrayBuffer>;
    } catch {
      return null;
    }
  };
  const next = (at: number): number => {
    const len = at + 4 <= b.length ? u32(b, at) : 0;
    if (len < 16 || len > PART + 16 || at + 4 + len > b.length) throw new Error('This file is damaged or cut short. It was not opened.');
    return at + 4 + len;
  };
  let at = HEADER, end = next(at);
  const first = record(at, 0, 2);
  if (!first) throw new Wrong(key ? 'Wrong password or key file.' : 'Wrong password.');
  const about = JSON.parse(new TextDecoder().decode(first)), parts: Uint8Array<ArrayBuffer>[] = [];
  for (let n = 1; ; n += 1) {
    at = end;
    end = next(at);
    // The last part says that it is the last one: nothing can be cut off unseen.
    const last = end === b.length, part = record(at, n, last ? 1 : 0);
    if (!part) throw new Error('This file was changed after it was locked. It was not opened.');
    parts.push(part);
    $('bar').style.transform = `scaleX(${end / b.length})`;
    if (last) break;
    if (n % 8 === 0) await new Promise((r) => setTimeout(r));
  }
  k.fill(0);
  return { about, parts };
}

/** The files of a folder: they lie in it as a tar. */
async function unpack(parts: Uint8Array<ArrayBuffer>[]): Promise<Entry[]> {
  const all = new Uint8Array(await new Blob(parts).arrayBuffer()), out: Entry[] = [];
  const text = (at: number, n: number) => new TextDecoder().decode(all.subarray(at, at + n)).split('\0')[0];
  let long = '';
  for (let at = 0; at + 512 <= all.length && all[at]; ) {
    const size = all[at + 124] & 0x80 ? Number(new DataView(all.buffer).getBigUint64(at + 128)) : parseInt(text(at + 124, 12).trim() || '0', 8), type = String.fromCharCode(all[at + 156]);
    const from = at + 512;
    if (type === 'L') long = text(from, size);
    else {
      const before = text(at + 257, 5) === 'ustar' ? text(at + 345, 155) : '';
      if (type === '0' || type === '\0') out.push({ name: long || (before ? `${before}/` : '') + text(at, 100), data: new Blob([all.slice(from, from + size)]) });
      long = '';
    }
    at = from + Math.ceil(size / 512) * 512;
  }
  return out;
}

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k += 1) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n;
});
/** All files in one ordinary ZIP, not made smaller. */
async function zip(files: Entry[]): Promise<Blob> {
  const parts: BlobPart[] = [], list: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const f of files) {
    const data = new Uint8Array(await f.data.arrayBuffer()), name = new TextEncoder().encode(f.name);
    let c = -1;
    for (const x of data) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
    const local = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    for (const [v, o] of [[local, 4], [entry, 6]] as const) {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x800, true);
      v.setUint16(o + 8, 0x21, true);
      v.setUint32(o + 10, ~c >>> 0, true);
      v.setUint32(o + 14, data.length, true);
      v.setUint32(o + 18, data.length, true);
      v.setUint16(o + 22, name.length, true);
    }
    entry.setUint32(42, at, true);
    parts.push(local.buffer as ArrayBuffer, name, data);
    list.push(new Uint8Array(entry.buffer as ArrayBuffer), name);
    at += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22)), size = list.reduce((n, l) => n + l.length, 0);
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...list, end.buffer as ArrayBuffer], { type: 'application/zip' });
}

const KIND: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', svg: 'image/svg+xml', bmp: 'image/bmp', mp4: 'video/mp4', webm: 'video/webm', mov: 'video/mp4', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', m4a: 'audio/mp4', flac: 'audio/flac', pdf: 'application/pdf', txt: 'text/plain', md: 'text/plain', csv: 'text/plain', json: 'text/plain', log: 'text/plain' };
const kindOf = (name: string) => KIND[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
const size = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${(n / 1e3).toFixed(0)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(1)} MB` : `${(n / 1e9).toFixed(2)} GB`);
const link = (b: Blob) => (urls.push(URL.createObjectURL(b)), urls[urls.length - 1]);
function save(name: string, data: Blob): void {
  const a = document.createElement('a');
  a.href = link(data);
  a.download = name.split('/').pop() || 'file';
  a.click();
}
async function show(e: Entry): Promise<void> {
  const kind = kindOf(e.name), box = $('look');
  box.replaceChildren();
  if (kind.startsWith('text') && e.data.size < 2e6) {
    const pre = document.createElement('pre');
    pre.textContent = await e.data.text();
    box.append(pre);
  } else if (kind) {
    const el = document.createElement(kind.startsWith('image') ? 'img' : kind.startsWith('video') ? 'video' : kind.startsWith('audio') ? 'audio' : 'iframe');
    el.src = link(new Blob([e.data], { type: kind }));
    if (el instanceof HTMLMediaElement) el.controls = true;
    if (el instanceof HTMLImageElement) el.alt = e.name;
    else el.title = e.name;
    box.append(el);
  }
}
function lock(): void {
  for (const u of urls.splice(0)) URL.revokeObjectURL(u);
  $('look').replaceChildren();
  $('files').replaceChildren();
  $('inside').hidden = true;
  $('gate').hidden = false;
  delete document.body.dataset.open;
  $('bar').style.transform = 'scaleX(0)';
  document.title = 'Locked file';
  clearTimeout(idle);
  $('pw').focus();
}
function list(name: string, files: Entry[], total: number): void {
  $('name').textContent = name;
  $('sum').textContent = files.length > 1 ? `${files.length} files, ${size(total)}` : size(total);
  // One file needs no list: it is shown, with one button to keep it.
  for (const f of files.length > 1 ? files : []) {
    const li = document.createElement('li'), words = document.createElement('button'), get = document.createElement('button');
    words.innerHTML = '<b></b><small></small>';
    words.firstElementChild!.textContent = f.name;
    words.lastElementChild!.textContent = size(f.data.size);
    words.disabled = !kindOf(f.name);
    words.onclick = () => void show(f);
    get.textContent = 'Save';
    get.className = 'do';
    get.onclick = () => save(f.name, f.data);
    li.append(words, get);
    $('files').append(li);
  }
  $('all').hidden = false;
  $('all').textContent = files.length > 1 ? 'Save all as ZIP' : 'Save';
  $('all').onclick = () => files.length === 1 ? save(name, files[0].data) : void zip(files).then((z) => save(`${name}.zip`, z));
  if (files.length === 1) void show(files[0]);
}
const stir = () => {
  if ($('inside').hidden) return;
  clearTimeout(idle);
  idle = window.setTimeout(lock, IDLE);
};

$('form').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const pw = $<HTMLInputElement>('pw'), go = $<HTMLButtonElement>('go');
  if (go.disabled) return;
  go.disabled = true;
  $('said').textContent = 'Checking the password. This takes a moment on purpose.';
  document.body.dataset.busy = 'true';
  // One picture first, so that the words are seen before the work begins.
  requestAnimationFrame(() => setTimeout(async () => {
    try {
      const { about, parts } = await open(pw.value);
      const files = about.kind === 'folder' ? await unpack(parts) : [{ name: about.name, data: new Blob(parts) }];
      pw.value = '';
      document.body.dataset.open = 'true';
      document.title = about.name;
      setTimeout(() => {
        $('gate').hidden = true;
        $('inside').hidden = false;
        list(about.name, files, about.size);
        stir();
      }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620);
      $('said').textContent = '';
    } catch (e) {
      $('said').textContent = e instanceof Error ? e.message : 'It could not be opened.';
      if (e instanceof Wrong) {
        document.body.dataset.wrong = 'true';
        setTimeout(() => delete document.body.dataset.wrong, 500);
        pw.select();
      }
    } finally {
      delete document.body.dataset.busy;
      go.disabled = false;
    }
  }, 30));
});
$('eye').onclick = () => {
  const pw = $<HTMLInputElement>('pw');
  pw.type = pw.type === 'password' ? 'text' : 'password';
  $('eye').textContent = pw.type === 'password' ? 'Show' : 'Hide';
};
$('again').onclick = lock;
$<HTMLInputElement>('key').onchange = (e) => {
  key = (e.target as HTMLInputElement).files?.[0] ?? null;
  $('keyname').textContent = key?.name ?? 'Choose the key file';
};
for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, stir, { passive: true });
// Only the first line is needed to know whether a key file belongs to it.
$('keyrow').hidden = atob(($('d').textContent ?? '').trim().slice(0, 32)).charCodeAt(20) !== 1;
