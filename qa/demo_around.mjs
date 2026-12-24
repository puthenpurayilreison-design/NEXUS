// Made-up answers for what is around NEXUS: copies of it, the computer that goes off by itself, the screens, what was copied, given and paired.
const ago = (days, h = 0) => new Date(Date.now() - days * 864e5 - h * 36e5).toISOString();
const DIR = 'E:\\NEXUS copies', MB = 1024 * 1024;
const holds = { counts: 9, vault: 48, documents: 6, chats: 31, study: 4, channels: 412, mailboxes: 3, media: 57, downloads: 23, codes: 12, transfers: 5 };
const copy = (n, days, size, more = {}) => ({ path: `${DIR}\\NEXUS copy ANNA-PC ${n}.nxsafe`, name: `NEXUS copy ANNA-PC ${n}.nxsafe`, size, at: ago(days, 3), computer: 'ANNA-PC', here: true, auto: true, ...more });

/** Making one takes a few seconds, as it does for real. */
const TAKES = 3600;
/** A picture of it in the middle: `hold.at` stops it there. */
export const hold = { at: null };
const idle = () => ({ doing: null, share: 0, done: null, wrong: null });
let every = 'week', keep = 5, now = idle(), from = 0, what = null;
let list = [copy('2026-12-23 21.04', 1, 61.4 * MB), copy('2026-12-16 21.10', 8, 60.9 * MB), copy('2026-12-09 20.58', 15, 58.2 * MB), { ...copy('2026-11-30 10.12', 24, 44.1 * MB, { computer: 'Portatile vecchio', here: false, auto: false }) }];
let before = [{ name: 'Before 2026-12-02 18.20', at: ago(22), size: 57 * MB }];
const state = () => {
  if (now.doing) {
    const share = hold.at ?? Math.min(1, (Date.now() - from) / TAKES);
    if (share < 1) now = { ...now, share };
    else if (now.doing === 'opening') now = { ...idle(), done: { ready: true, about: { version: '1.0.0.73', made: what.at, computer: what.computer }, holds: { ...holds, counts: 7, vault: 45, media: 49 }, here: holds } };
    else { const c = { ...copy('2026-12-24 18.30', 0, 61.6 * MB, { auto: false }), at: ago(0) }; list = [c, ...list.filter((x) => x.name !== c.name)]; now = { ...idle(), done: { path: c.path, name: c.name, size: c.size, files: 128, holds } }; }
  }
  return { dir: DIR, there: true, same_disk: false, every, keep, password: every !== 'never', list, last: list.find((c) => c.auto)?.at ?? null, late: false, now, before, computer: 'ANNA-PC' };
};
const begin = (doing) => { now = { ...idle(), doing }; from = Date.now(); return state(); };

/** A still of a film: a sky, the sea and a light on it. */
const still = (n) => { const [a, b, c] = [['#0b2a4a', '#f0a35e', '#1c4d6b'], ['#20143d', '#e0637a', '#2b2f63'], ['#0d3b3e', '#f2d08a', '#155e63']][n]; return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 192 108"><defs><linearGradient id="s" x2="0" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="192" height="108" fill="url(#s)"/><circle cx="${60 + n * 30}" cy="62" r="11" fill="#fff3d6"/><rect y="66" width="192" height="42" fill="${c}"/><rect x="${50 + n * 30}" y="68" width="20" height="3" rx="1.5" fill="#fff3d6" opacity=".7"/><rect x="${54 + n * 30}" y="76" width="12" height="2" rx="1" fill="#fff3d6" opacity=".45"/></svg>`; };

let then = 'nothing';
const power = () => ({ then, phase: then === 'nothing' ? 'idle' : 'working', left: null, span: 60000 });
export const around = {
  copies_state: state, copies_make: () => begin('making'), copies_stop: () => { now = { ...idle(), wrong: 'Stopped.' }; return state(); }, copies_leave: () => { now = idle(); return state(); },
  copies_open: (a) => { what = list.find((c) => c.path === a.path) ?? list[0]; return begin('opening'); }, copies_every: (a) => { every = a.every; keep = a.keep ?? keep; return state(); },
  copies_delete: (a) => { list = list.filter((c) => c.path !== a.path); return state(); }, copies_forget: (a) => { before = before.filter((b) => b.name !== a.name); return state(); },
  power_state: () => ({ can: ['sleep', 'hibernate', 'off'], power: power(), working: true }), power_after: (a) => { then = a.then; return power(); }, power_now: () => { then = 'nothing'; return power(); },
  screens: () => ({ screens: [{ name: 'Screen of the laptop', main: true, here: true, width: 1920, height: 1200, hz: 165, best: 165 }, { name: 'DELL S2721', main: false, here: false, width: 2560, height: 1440, hz: 60, best: 144 }] }),
  window_info: () => ({ native: false, zoom: null, can_pick_folder: false, around: true }),
  given_take: () => ({ things: [] }), given_inside: () => ({ files: [], more: false }), clipboard_look: () => null, clipboard_files: () => ({ things: [] }), play_now: () => ({ full: null }), page_memory: () => ({}), page_memory_back: () => ({ memory: null }),
  phone_status: () => ({ on: false, address: null, problem: null, pair: null, phones: [{ id: 'p1', name: 'iPhone di Anna', seen: Math.round(Date.now() / 1000) - 7200, added: Math.round(Date.now() / 1000) - 2592000 }] }),
  myai_chosen: () => [], myai_list: () => [],
  clip_still: (a) => ({ picture: `data:image/svg+xml;utf8,${encodeURIComponent(still(String(a.path).length % 3))}` }),
  cleaner_places: () => [{ name: 'Downloads', path: 'C:\\Users\\anna\\Downloads' }, { name: 'Desktop', path: 'C:\\Users\\anna\\Desktop' }, { name: 'Pictures', path: 'C:\\Users\\anna\\Pictures' }, { name: 'Videos', path: 'C:\\Users\\anna\\Videos' }],
  order_rounds: () => [{ id: 'r1', at: ago(3), count: 64, name: 'Downloads', path: 'C:\\Users\\anna\\Downloads', undone: false, what: 'tidy' }, { id: 'r2', at: ago(9), count: 118, name: 'Vacanze', path: 'C:\\Users\\anna\\Pictures\\Vacanze', undone: false, what: 'rename' }],
  order_rules: () => [{ words: 'logistica, magazzino', folder: 'Scuola/Logistica' }], qr_many_state: () => ({ running: false }),
};
