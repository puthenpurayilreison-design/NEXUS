/** The files inside: a folder lies in it as a tar, and is given back as an ordinary ZIP. Read piece by piece, never all at once. */
export interface Entry { name: string; data: Blob }

export async function unpack(all: Blob): Promise<Entry[]> {
  const out: Entry[] = [];
  let long = '';
  for (let at = 0; at + 512 <= all.size; ) {
    const h = new Uint8Array(await all.slice(at, at + 512).arrayBuffer());
    if (!h[0]) break;
    const text = (from: number, n: number) => new TextDecoder().decode(h.subarray(from, from + n)).split('\0')[0];
    const size = h[124] & 0x80 ? Number(new DataView(h.buffer).getBigUint64(128)) : parseInt(text(124, 12).trim() || '0', 8), type = String.fromCharCode(h[156]);
    const from = at + 512;
    if (type === 'L') long = (await all.slice(from, from + size).text()).split('\0')[0];
    else {
      const before = text(257, 5) === 'ustar' ? text(345, 155) : '';
      if (type === '0' || type === '\0') out.push({ name: long || (before ? `${before}/` : '') + text(0, 100), data: all.slice(from, from + size) });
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
export async function zip(files: Entry[]): Promise<Blob> {
  const parts: BlobPart[] = [], list: Uint8Array<ArrayBuffer>[] = [];
  let at = 0;
  for (const f of files) {
    const name = new TextEncoder().encode(f.name);
    let c = -1;
    for (let i = 0; i < f.data.size; i += 1 << 22) for (const x of new Uint8Array(await f.data.slice(i, i + (1 << 22)).arrayBuffer())) c = TABLE[(c ^ x) & 255] ^ (c >>> 8);
    const local = new DataView(new ArrayBuffer(30)), entry = new DataView(new ArrayBuffer(46));
    local.setUint32(0, 0x04034b50, true);
    entry.setUint32(0, 0x02014b50, true);
    entry.setUint16(4, 20, true);
    for (const [v, o] of [[local, 4], [entry, 6]] as const) {
      v.setUint16(o, 20, true);
      v.setUint16(o + 2, 0x800, true);
      v.setUint16(o + 8, 0x21, true);
      v.setUint32(o + 10, ~c >>> 0, true);
      v.setUint32(o + 14, f.data.size, true);
      v.setUint32(o + 18, f.data.size, true);
      v.setUint16(o + 22, name.length, true);
    }
    entry.setUint32(42, at, true);
    parts.push(local.buffer as ArrayBuffer, name, f.data);
    list.push(new Uint8Array(entry.buffer as ArrayBuffer), name);
    at += 30 + name.length + f.data.size;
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
export const kindOf = (name: string) => KIND[name.split('.').pop()?.toLowerCase() ?? ''] ?? '';
const plain = (n: number, d: number) => n.toLocaleString(navigator.language, { maximumFractionDigits: d });
export const size = (n: number) => (n < 1000 ? `${n} B` : n < 1e6 ? `${plain(n / 1e3, 0)} KB` : n < 1e9 ? `${plain(n / 1e6, 1)} MB` : `${plain(n / 1e9, 2)} GB`);
