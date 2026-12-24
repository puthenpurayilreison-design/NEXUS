import type { VaultItem } from '../../types/nexus';

export type Kind = '' | 'email_password' | 'code_password' | 'access_key';

/** What is written on the entry, without the parts nobody types. */
export const siteOf = (url: string): string => {
  const t = url.trim();
  if (!t) return '';
  try {
    return new URL(/^[a-z][a-z0-9+.-]*:/i.test(t) ? t : `https://${t}`).hostname.replace(/^www\./, '') || t;
  } catch {
    return t;
  }
};
export const linkOf = (url: string): string | null => {
  const t = url.trim();
  if (!t) return null;
  const full = /^https?:\/\//i.test(t) ? t : /^[a-z][a-z0-9+.-]*:/i.test(t) ? null : `https://${t}`;
  try {
    return full ? new URL(full).href : null;
  } catch {
    return null;
  }
};
export const whoOf = (i: VaultItem): string => i.data.email || (i.data.credential_type === 'code_password' ? '' : i.data.username) || siteOf(i.data.url) || i.category;

const COMMON = [
  'password', 'passwort', 'qwerty', 'letmein', 'admin', 'welcome', 'iloveyou', 'login', 'monkey', 'dragon', 'master', 'sunshine', 'princess', 'football',
  'ciao', 'amore', 'juventus', 'inter', 'milan', 'napoli', 'roma', 'andrea', 'francesco', 'giuseppe', 'alessandro', 'francesca', 'stella', 'nexus',
];
const ROWS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', '1234567890', 'abcdefghijklmnopqrstuvwxyz'];

const LABELS = ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'];
export interface Strength {
  /** 0 to 4 */
  score: number;
  label: string;
}

/**
 * How hard a password is to guess, counted in bits: every free character
 * counts in full, repetitions, runs like "1234" and well-known words hardly.
 */
export function strengthOf(pw: string): Strength {
  if (!pw) return { score: 0, label: '' };
  const pool = (/[a-z]/.test(pw) ? 26 : 0) + (/[A-Z]/.test(pw) ? 26 : 0) + (/\d/.test(pw) ? 10 : 0) + (/[^\w]|_/.test(pw) ? 32 : 0) || 26;
  const each = Math.log2(pool);
  const low = pw.toLowerCase();
  const cheap = new Array<boolean>(pw.length).fill(false);
  for (let i = 1; i < pw.length; i += 1) if (low[i] === low[i - 1]) cheap[i] = true;
  for (const row of ROWS)
    for (const line of [row, [...row].reverse().join('')])
      for (let i = 0; i + 3 <= low.length; i += 1) if (line.includes(low.slice(i, i + 3))) cheap[i + 1] = cheap[i + 2] = true;
  for (const word of COMMON) {
    const at = low.replace(/0/g, 'o').replace(/[1!]/g, 'i').replace(/3/g, 'e').replace(/[4@]/g, 'a').replace(/\$/g, 's').indexOf(word);
    if (at >= 0) for (let i = at + 2; i < at + word.length; i += 1) cheap[i] = true;
  }
  // Words are picked out of a list, not letter by letter: a list of two thousand gives eleven bits for each.
  const parts = pw.split(/[-_. ]+/).filter(Boolean), words = parts.filter((w) => /^[A-ZÀ-Þ]?[a-zà-ÿ]{2,}\d{0,2}$/.test(w)).length;
  if (words > 2 && parts.every((w) => /^(?:[A-ZÀ-Þ]?[a-zà-ÿ]{2,}\d{0,2}|\d{1,4})$/.test(w))) {
    const score = words < 4 ? 1 : words < 6 ? 2 : words < 8 ? 3 : 4;
    return { score, label: LABELS[score] };
  }
  // "Estate2024!" is the first thing anybody tries: one word and a number.
  const plain = /^[a-z]{2,12}[^a-z]{0,6}$/.test(low) || /^\d{1,12}$/.test(pw);
  const bits = Math.min(plain ? 40 : Infinity, cheap.reduce((sum, c) => sum + (c ? 0.6 : each), 0));
  const score = bits < 30 ? 0 : bits < 46 ? 1 : bits < 64 ? 2 : bits < 88 ? 3 : 4;
  return { score, label: LABELS[score] };
}

/** Two years. Old is no fault: it is only worth knowing. */
const OLD_MS = 2 * 365.25 * 86_400_000;
/** Sites that can ask for a code of six numbers, too. */
const WITH_CODES = 'google.com github.com gitlab.com discord.com instagram.com facebook.com x.com twitter.com reddit.com twitch.tv amazon.it amazon.com amazon.de amazon.fr amazon.es amazon.co.uk microsoft.com live.com epicgames.com ea.com ubisoft.com nintendo.com playstation.com paypal.com dropbox.com linkedin.com tiktok.com snapchat.com proton.me mega.nz openai.com chatgpt.com huggingface.co mozilla.org cloudflare.com npmjs.com wordpress.com binance.com coinbase.com'.split(' ');

export type Trouble = 'leaked' | 'weak' | 'shared' | 'old' | 'bare';
export interface Health {
  weak: Set<string>;
  /** Entry id → names of the other entries with the same password. */
  shared: Map<string, string[]>;
  /** Entry id → how often its password is in the list of known leaks. */
  leaked: Map<string, number>;
  /** Entry id → since when it has the same password. */
  old: Map<string, string>;
  /** The site can ask for a code, and here is no key for it. */
  bare: Set<string>;
  /** Entries with a password, and those with nothing to change. */
  all: number;
  good: number;
  /** The oldest day on which all passwords had been looked for in the list of known leaks. */
  asked: string | null;
}
/** Since when the password is what it is: known, or at least as long as nothing was changed. */
export const sinceOf = (i: VaultItem): string => i.data.password_at ?? i.updated_at;

export function healthOf(items: VaultItem[]): Health {
  const h: Health = { weak: new Set(), shared: new Map(), leaked: new Map(), old: new Map(), bare: new Set(), all: 0, good: 0, asked: null };
  const by = new Map<string, VaultItem[]>();
  const mine = items.filter((i) => i.data.password && i.data.credential_type !== 'access_key');
  for (const i of mine) {
    if (strengthOf(i.data.password).score <= 1) h.weak.add(i.id);
    if (i.data.leaked?.times) h.leaked.set(i.id, i.data.leaked.times);
    if (Date.now() - Date.parse(sinceOf(i)) > OLD_MS) h.old.set(i.id, sinceOf(i));
    const site = siteOf(i.data.url).toLowerCase();
    if (!i.data.otp && WITH_CODES.some((d) => site === d || site.endsWith(`.${d}`))) h.bare.add(i.id);
    by.set(i.data.password, [...(by.get(i.data.password) ?? []), i]);
  }
  for (const group of by.values()) if (group.length > 1) for (const i of group) h.shared.set(i.id, group.filter((o) => o !== i).map((o) => o.data.title));
  h.all = mine.length;
  h.good = mine.filter((i) => !toChange(i.id, h)).length;
  h.asked = mine.length && mine.every((i) => i.data.leaked) ? mine.map((i) => i.data.leaked!.at).sort()[0] : null;
  return h;
}
export const toChange = (id: string, h: Health): boolean => h.weak.has(id) || h.shared.has(id) || h.leaked.has(id);
export const has = (id: string, t: Trouble, h: Health): boolean => h[t].has(id);

/** The entry a 2FA key belongs to: the same site or name, best with the same user; `null` when there is none. */
export function homeOf(key: { title: string; user: string }, items: VaultItem[]): string | null {
  const flat = (s: string) => s.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g, ''), title = flat(key.title), user = key.user.toLowerCase();
  const rate = (i: VaultItem) => {
    const site = flat(siteOf(i.data.url).split('.').slice(-2)[0] ?? ''), name = flat(i.data.title), who = [i.data.username, i.data.email].map((x) => x.toLowerCase()).filter(Boolean);
    const place = title && (name === title || site === title) ? 4 : title.length > 3 && (name.includes(title) || (site.length > 3 && title.includes(site))) ? 2 : 0;
    const same = user && who.includes(user) ? 2 : 0;
    return !place || (user && who.length && !same) ? 0 : place + same + (i.data.otp ? 0 : 1);
  };
  const best = items.map((i) => ({ id: i.id, r: rate(i) })).sort((a, b) => b.r - a.r)[0];
  return best && best.r > 0 ? best.id : null;
}

/* ---- passwords saved by a browser ------------------------------------------ */

export interface Login {
  title: string;
  url: string;
  username: string;
  password: string;
  notes: string;
  folder: string;
  /** Its 2FA key, when the file has one. */
  otp: string;
  /** When the password was changed, when the file says so (Firefox). */
  since?: string;
}

function rowsOf(text: string): string[][] {
  const first = text.slice(0, text.indexOf('\n') + 1 || undefined);
  const sep = [',', ';', '\t'].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i += 1;
      row.push(cell);
      if (row.some((v) => v)) rows.push(row);
      row = [];
      cell = '';
    } else cell += c;
  }
  row.push(cell);
  if (row.some((v) => v)) rows.push(row);
  return rows;
}

const NAMES: Record<Exclude<keyof Login, 'since'>, string[]> = {
  title: ['name', 'title', 'account', 'nome', 'titolo'],
  url: ['url', 'login_uri', 'website', 'web site', 'hostname', 'urls', 'sito'],
  username: ['username', 'login_username', 'user name', 'user', 'login', 'login name', 'email', 'utente'],
  password: ['password', 'login_password', 'pass'],
  notes: ['note', 'notes', 'extra', 'comments', 'comment'],
  folder: ['folder', 'grouping', 'group', 'vault', 'cartella'],
  otp: ['login_totp', 'totp', 'otpauth', 'otpsecret', 'otp', '2fa'],
};

/** Reads the files Chrome, Edge, Firefox, Safari, Bitwarden and others write. */
export function loginsIn(text: string): Login[] {
  const rows = rowsOf(text.replace(/^﻿/, ''));
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(NAMES).map(([k, names]) => [k, names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1])) as Record<keyof typeof NAMES, number>;
  const changed = head.indexOf('timepasswordchanged');
  if (at.password < 0) throw new Error('There are no passwords in this file. Choose the CSV file your browser saved.');
  return rows
    .map((r) => {
      const get = (k: keyof typeof NAMES) => (at[k] >= 0 ? (r[at[k]] ?? '') : '').trim();
      const url = get('url');
      return { title: get('title') || siteOf(url) || 'Login', url, username: get('username'), password: at.password >= 0 ? (r[at.password] ?? '') : '', notes: get('notes'), folder: get('folder').split(/[\\/]/).pop() ?? '', otp: get('otp'), ...(changed >= 0 && Number(r[changed]) > 0 ? { since: new Date(Number(r[changed])).toISOString() } : {}) };
    })
    .filter((l) => l.password || l.notes || l.otp);
}
