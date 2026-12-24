/**
 * The page inside a file locked with "Opens anywhere". It is the opener and the locked content in one HTML file: any browser
 * opens it, without NEXUS and without a connection. The content is exactly what a .nxsafe file holds, written as base64 at the
 * end of the page.
 *
 * The page may load nothing and send nothing (see the policy in scripts/build-opener.mjs).
 * Built by scripts/build-opener.mjs into nexus-core/src/security_opener.html.
 */
import type { Source } from './crypt';
import { $, door } from './ui';

let bytes: Uint8Array<ArrayBuffer> | null = null;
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
door(async (): Promise<Source> => { const b = read(); return { size: b.length, slice: async (from, to) => b.slice(from, to) }; });
// Only the first line is needed to know whether a key file belongs to it.
$('keyrow').hidden = atob(($('d').textContent ?? '').trim().slice(0, 32)).charCodeAt(20) !== 1;
