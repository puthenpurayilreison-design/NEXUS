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
  // "Estate2024!" is the first thing anybody tries: one word and a number.
  const plain = /^[a-z]{2,12}[^a-z]{0,6}$/.test(low) || /^\d{1,12}$/.test(pw);
  const bits = Math.min(plain ? 40 : Infinity, cheap.reduce((sum, c) => sum + (c ? 0.6 : each), 0));
  const score = bits < 30 ? 0 : bits < 46 ? 1 : bits < 64 ? 2 : bits < 88 ? 3 : 4;
  return { score, label: ['Very weak', 'Weak', 'Fair', 'Strong', 'Very strong'][score] };
}

export interface Health {
  weak: Set<string>;
  /** Entry id → names of the other entries with the same password. */
  shared: Map<string, string[]>;
}

export function healthOf(items: VaultItem[]): Health {
  const weak = new Set<string>();
  const shared = new Map<string, string[]>();
  const by = new Map<string, VaultItem[]>();
  for (const i of items) {
    if (!i.data.password || i.data.credential_type === 'access_key') continue;
    if (strengthOf(i.data.password).score <= 1) weak.add(i.id);
    by.set(i.data.password, [...(by.get(i.data.password) ?? []), i]);
  }
  for (const group of by.values()) if (group.length > 1) for (const i of group) shared.set(i.id, group.filter((o) => o !== i).map((o) => o.data.title));
  return { weak, shared };
}

/* ---- passwords saved by a browser ------------------------------------------ */

export interface Login {
  title: string;
  url: string;
  username: string;
  password: string;
  notes: string;
  folder: string;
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

const NAMES: Record<keyof Login, string[]> = {
  title: ['name', 'title', 'account', 'nome', 'titolo'],
  url: ['url', 'login_uri', 'website', 'web site', 'hostname', 'urls', 'sito'],
  username: ['username', 'login_username', 'user name', 'user', 'login', 'login name', 'email', 'utente'],
  password: ['password', 'login_password', 'pass'],
  notes: ['note', 'notes', 'extra', 'comments', 'comment'],
  folder: ['folder', 'grouping', 'group', 'vault', 'cartella'],
};

/** Reads the files Chrome, Edge, Firefox, Safari, Bitwarden and others write. */
export function loginsIn(text: string): Login[] {
  const rows = rowsOf(text.replace(/^﻿/, ''));
  const head = (rows.shift() ?? []).map((h) => h.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(NAMES).map(([k, names]) => [k, names.map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1])) as Record<keyof Login, number>;
  // The key of the codes with six numbers has no place of its own here. Left out without a word, it would be lost with the file.
  const code = ['login_totp', 'totp', 'otpauth', 'otpsecret', 'otp', '2fa'].map((n) => head.indexOf(n)).find((i) => i >= 0) ?? -1;
  if (at.password < 0) throw new Error('There are no passwords in this file. Choose the CSV file your browser saved.');
  return rows
    .map((r) => {
      const get = (k: keyof Login) => (at[k] >= 0 ? (r[at[k]] ?? '') : '').trim();
      const url = get('url');
      return { title: get('title') || siteOf(url) || 'Login', url, username: get('username'), password: at.password >= 0 ? (r[at.password] ?? '') : '', notes: [get('notes'), code >= 0 && r[code]?.trim() ? `2FA key: ${r[code].trim()}` : ''].filter(Boolean).join('\n'), folder: get('folder').split(/[\\/]/).pop() ?? '' };
    })
    .filter((l) => l.password || l.notes);
}
