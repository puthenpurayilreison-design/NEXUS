/** The door and the room behind it: a password opens it, and what is inside stays in the memory of this tab until it is locked again, closed, or left alone for ten minutes. */
import { open, Wrong, type Source } from './crypt';
import { kindOf, size, unpack, zip, type Entry } from './files';
import { italian, words } from './words';

const IDLE = 10 * 60_000;
export const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
export const say = (text: string) => { $('said').textContent = text; };
export const bar = (share: number) => { $('bar').style.transform = `scaleX(${share})`; };
const urls: string[] = [];
let key: File | null = null;
let idle = 0;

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
  bar(0);
  document.title = words('Locked file', 'File chiuso');
  clearTimeout(idle);
  $('pw').focus();
}
/** The share sheet of a phone puts a picture among the photos; a download only among the files. */
async function shareTo(name: string, data: Blob): Promise<void> {
  const file = new File([data], name.split('/').pop() || 'file', { type: kindOf(name) || 'application/octet-stream' });
  try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error).name !== 'AbortError') save(name, data); }
}
const canShare = (name: string, data: Blob) => navigator.maxTouchPoints > 1 && Boolean(navigator.canShare?.({ files: [new File([data.slice(0, 1)], name.split('/').pop() || 'file', { type: kindOf(name) || 'application/octet-stream' })] }));
function list(name: string, files: Entry[], total: number): void {
  $('name').textContent = name;
  $('sum').textContent = files.length > 1 ? `${files.length} ${words('files', 'file')}, ${size(total)}` : size(total);
  // One file needs no list: it is shown, with one button to keep it.
  for (const f of files.length > 1 ? files : []) {
    const li = document.createElement('li'), words1 = document.createElement('button'), get = document.createElement('button');
    words1.innerHTML = '<b></b><small></small>';
    words1.firstElementChild!.textContent = f.name;
    words1.lastElementChild!.textContent = size(f.data.size);
    words1.disabled = !kindOf(f.name);
    words1.onclick = () => void show(f);
    get.textContent = words('Save', 'Salva');
    get.className = 'do';
    get.onclick = () => (canShare(f.name, f.data) ? void shareTo(f.name, f.data) : save(f.name, f.data));
    li.append(words1, get);
    $('files').append(li);
  }
  const all = $<HTMLButtonElement>('all');
  all.hidden = false;
  all.textContent = files.length > 1 ? words('Save all as ZIP', 'Salva tutto in uno ZIP') : words('Save', 'Salva');
  all.onclick = async () => {
    if (files.length === 1) return canShare(name, files[0].data) ? shareTo(name, files[0].data) : save(name, files[0].data);
    all.disabled = true;
    try { save(`${name}.zip`, await zip(files)); } finally { all.disabled = false; }
  };
  if (files.length === 1) void show(files[0]);
}
const stir = () => {
  if ($('inside').hidden) return;
  clearTimeout(idle);
  idle = window.setTimeout(lock, IDLE);
};

/** `source` is asked for only when the password is there: nothing is fetched before. */
export function door(source: () => Promise<Source>): void {
  document.documentElement.lang = italian ? 'it' : 'en';
  document.title = words('Locked file', 'File chiuso');
  for (const [id, en, it] of [['title', 'This file is locked', 'Questo file è chiuso'], ['note', 'Type its password. It opens here, on this device, and nothing is sent anywhere.', 'Scrivi la sua password. Si apre qui, su questo dispositivo, e niente viene mandato altrove.'], ['go', 'Open', 'Apri'], ['eye', 'Show', 'Mostra'], ['again', 'Lock again', 'Richiudi'], ['keyname', 'Choose the key file', 'Scegli il file chiave']]) $(id).textContent = words(en, it);
  $<HTMLInputElement>('pw').placeholder = 'Password';
  $('form').addEventListener('submit', (ev) => {
    ev.preventDefault();
    const pw = $<HTMLInputElement>('pw'), go = $<HTMLButtonElement>('go');
    if (go.disabled) return;
    go.disabled = true;
    say(words('Checking the password. This takes a moment on purpose.', 'Controllo la password. Ci mette un momento apposta.'));
    document.body.dataset.busy = 'true';
    // One picture first, so that the words are seen before the work begins.
    requestAnimationFrame(() => setTimeout(async () => {
      try {
        const { about, data } = await open(await source(), pw.value, key, bar);
        const files = about.kind === 'folder' ? await unpack(data) : [{ name: about.name, data }];
        pw.value = '';
        document.body.dataset.open = 'true';
        document.title = about.name;
        setTimeout(() => {
          $('gate').hidden = true;
          $('inside').hidden = false;
          list(about.name, files, about.size);
          stir();
        }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620);
        say('');
      } catch (e) {
        say(e instanceof Error ? e.message : words('It could not be opened.', 'Non si è potuto aprire.'));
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
    $('eye').textContent = pw.type === 'password' ? words('Show', 'Mostra') : words('Hide', 'Nascondi');
  };
  $('again').onclick = lock;
  $<HTMLInputElement>('key').onchange = (e) => {
    key = (e.target as HTMLInputElement).files?.[0] ?? null;
    $('keyname').textContent = key?.name ?? words('Choose the key file', 'Scegli il file chiave');
  };
  for (const e of ['pointerdown', 'keydown', 'wheel', 'touchstart']) addEventListener(e, stir, { passive: true });
}
