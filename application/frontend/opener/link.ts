/**
 * The page a link to a locked file leads to (Transfers, with a password). What the link knows stands after its #, which a
 * browser never sends to a server: where the locked file lies, how large it is and until when. The password is not in it.
 *
 * The locked file is fetched when the password was typed, from the few places NEXUS sends to and from nowhere else (see the
 * policy in scripts/build-opener.mjs). A place that does not let another page read its files is no dead end: then the file is
 * saved first and chosen here. Built by scripts/build-opener.mjs into share/open.html.
 */
import type { Source } from './crypt';
import { size } from './files';
import { $, door, say } from './ui';
import { italian, words } from './words';

const HOSTS = ['files.catbox.moe', 'litter.catbox.moe', 'litterbox.catbox.moe', 'pixeldrain.com'];
interface Told { url: URL; size: number; until: Date | null }

function told(hash: string): Told | null {
  try {
    if (hash.length > 4000) return null;
    const p = new URLSearchParams(hash.slice(1)), raw = p.get('u') ?? '', url = new URL(atob(raw.replace(/-/g, '+').replace(/_/g, '/'))), n = Number(p.get('s')), e = p.get('e');
    const until = e ? new Date(e) : null;
    if (url.protocol !== 'https:' || url.username || url.password || url.port || url.search || url.hash || !HOSTS.includes(url.hostname)) return null;
    if (!(url.hostname === 'pixeldrain.com' ? /^\/api\/file\/[a-z0-9]+$/i : /^\/[\w.-]+$/).test(url.pathname)) return null;
    return Number.isSafeInteger(n) && n > 0 && (!until || Number.isFinite(until.getTime())) ? { url, size: n, until } : null;
  } catch { return null; }
}

/** What has arrived so far can be read already: the password is checked after the first kilobytes. */
class Feed implements Source {
  private done: Blob[] = [];
  private some: Uint8Array<ArrayBuffer>[] = [];
  private held = 0;
  private have = 0;
  private wake: (() => void)[] = [];
  failed: Error | null = null;
  constructor(readonly size: number) {}
  push(b: Uint8Array<ArrayBuffer>): void {
    this.some.push(b);
    this.held += b.length;
    this.have += b.length;
    if (this.held > 1 << 23) this.pack();
    this.stir();
  }
  private pack(): void { if (this.some.length) this.done.push(new Blob(this.some)); this.some = []; this.held = 0; }
  private stir(): void { for (const f of this.wake.splice(0)) f(); }
  fail(e: Error): void { this.failed = e; this.stir(); }
  get share(): number { return this.have / this.size; }
  async slice(from: number, to: number): Promise<Uint8Array<ArrayBuffer>> {
    while (this.have < to) {
      if (this.failed) throw this.failed;
      await new Promise<void>((r) => this.wake.push(r));
    }
    this.pack();
    return new Uint8Array(await new Blob(this.done).slice(from, to).arrayBuffer());
  }
}
class Shut extends Error {}

const what = told(location.hash);
let chosen: File | null = null;
let feed: Feed | null = null;

/** Fetched once, however often the password is tried. */
async function fetched(t: Told): Promise<Feed> {
  if (feed && !feed.failed) return feed;
  let r: Response;
  try { r = await fetch(t.url, { referrerPolicy: 'no-referrer', credentials: 'omit' }); } catch { throw new Shut(); }
  if (r.status === 404 || r.status === 410) throw new Error(words('This file is no longer available. Ask the sender to send it again.', 'Questo file non è più disponibile. Chiedi a chi te l’ha mandato di inviarlo di nuovo.'));
  if (!r.ok || !r.body) throw new Shut();
  const f = (feed = new Feed(t.size)), reader = r.body.getReader();
  void (async () => {
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        f.push(value as Uint8Array<ArrayBuffer>);
      }
      if (f.share < 1) f.fail(new Error(words('Only a part of the file arrived. Try again.', 'È arrivata solo una parte del file. Riprova.')));
    } catch { f.fail(new Error(words('The connection broke. Try again.', 'La connessione è caduta. Riprova.'))); }
  })();
  return f;
}
/** This place lets no other page read its files: two steps instead of one. */
function byHand(t: Told): void {
  $('hand').hidden = false;
  const get = $<HTMLAnchorElement>('get');
  get.href = t.url.hostname === 'pixeldrain.com' ? `${t.url.href}?download` : t.url.href;
  get.textContent = words('1. Save the locked file', '1. Salva il file chiuso');
  $('pickname').textContent = words('2. Choose it here', '2. Sceglilo qui');
}

if (!what || (what.until && what.until <= new Date())) {
  document.documentElement.lang = italian ? 'it' : 'en';
  $('form').hidden = true;
  $('title').textContent = what ? words('No longer here', 'Non c’è più') : words('This link does not work', 'Questo link non funziona');
  $('note').textContent = what ? words('This file was only for a while. Ask the sender to send it again.', 'Questo file era a tempo. Chiedi a chi te l’ha mandato di inviarlo di nuovo.') : words('Copy the whole link again, up to its last letter.', 'Copia di nuovo tutto il link, fino all’ultima lettera.');
} else {
  door(async () => {
    if (chosen) return { size: chosen.size, slice: async (from, to) => new Uint8Array(await chosen!.slice(from, to).arrayBuffer()) };
    try { return await fetched(what); } catch (e) {
      if (!(e instanceof Shut)) throw e;
      byHand(what);
      throw new Error(words('This place does not hand the file to another page. Two steps instead:', 'Questo servizio non passa il file a un’altra pagina. Due passi invece:'));
    }
  });
  const until = what.until?.toLocaleString(navigator.language, { weekday: 'long', hour: '2-digit', minute: '2-digit' });
  $('note').textContent = words(`Someone sent you ${size(what.size)} with NEXUS${until ? `, here until ${until}` : ''}. Type the password you were given: it opens here, on this device.`, `Ti hanno mandato ${size(what.size)} con NEXUS${until ? `, qui fino a ${until}` : ''}. Scrivi la password che ti hanno dato: si apre qui, su questo dispositivo.`);
  $<HTMLInputElement>('pick').onchange = (e) => {
    chosen = (e.target as HTMLInputElement).files?.[0] ?? null;
    if (!chosen) return;
    $('pickname').textContent = chosen.name;
    say(words('Now press Open.', 'Ora premi Apri.'));
  };
}
addEventListener('hashchange', () => location.reload());
