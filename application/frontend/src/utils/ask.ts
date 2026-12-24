/**
 * What a line written in the search can mean, before anything is looked up: a sum, a measure in another
 * unit, the other names of a tool (English and Italian), and a word with one letter wrong. Pure functions.
 */
import type { ModuleId } from '../types/nexus';
import { LANG } from './lang';

/** "20% of 50", "3,5 * (2+1)", "2^10". Nothing when it is not a sum, or has no result. */
export function sum(text: string): number | null {
  const t = text.trim().replace(/^=/, '').replace(/(\d)\s*[x×]\s*(?=[\d(])/gi, '$1*').replace(/÷|:/g, '/').replace(/−/g, '-').replace(/%\s*(?:of|di)\s+/gi, '%*').replace(/(\d),(\d)/g, '$1.$2').replace(/\s+/g, '');
  if (!/^[\d.+\-*/^()%]+$/.test(t) || !/\d.*[+\-*/^%]/.test(t) || /^\d{1,4}([-/.])\d{1,2}(\1\d{1,4})?$/.test(t)) return null;
  let i = 0;
  const fail = (): never => { throw new Error('not a sum'); };
  const atom = (): number => {
    if (t[i] === '-') { i += 1; return -power(); }
    if (t[i] === '+') { i += 1; return power(); }
    let v: number;
    if (t[i] === '(') { i += 1; v = add(); if (t[i] !== ')') fail(); i += 1; }
    else { const m = /^(\d+\.?\d*|\.\d+)/.exec(t.slice(i)); if (!m) return fail(); i += m[0].length; v = Number(m[0]); }
    while (t[i] === '%') { i += 1; v /= 100; }
    return v;
  };
  const power = (): number => { const a = atom(); if (t[i] !== '^') return a; i += 1; return a ** power(); };
  const times = (): number => { let a = power(); while (t[i] === '*' || t[i] === '/') { const op = t[i]; i += 1; const b = power(); a = op === '*' ? a * b : a / b; } return a; };
  const add = (): number => {
    let a = times();
    while (t[i] === '+' || t[i] === '-') {
      const op = t[i]; i += 1;
      const from = i, b = times(), part = /^[\d.]+%$/.test(t.slice(from, i)) ? a * b : b; // 50 + 10% is 55, as on a calculator
      a = op === '+' ? a + part : a - part;
    }
    return a;
  };
  try {
    const v = add();
    return i === t.length && Number.isFinite(v) ? Number(v.toPrecision(12)) : null;
  } catch {
    return null;
  }
}

/** Factor to the base of the group. Temperatures have their own rule. */
const UNITS: Record<string, [string, number, string]> = {};
const unit = (group: string, factor: number, shown: string, names: string) => names.split(' ').forEach((n) => (UNITS[n] = [group, factor, shown]));
unit('length', 0.001, 'mm', 'mm'); unit('length', 0.01, 'cm', 'cm'); unit('length', 1, 'm', 'm metri metro meters meter'); unit('length', 1000, 'km', 'km chilometri kilometers'); unit('length', 0.0254, 'in', 'in inch inches pollici pollice'); unit('length', 0.3048, 'ft', 'ft feet foot piedi piede'); unit('length', 0.9144, 'yd', 'yd yards yard'); unit('length', 1609.344, 'mi', 'mi miles mile miglia miglio'); unit('length', 1852, 'nmi', 'nmi nm');
unit('weight', 1, 'g', 'g grams grammi'); unit('weight', 1000, 'kg', 'kg chili chilo kilos'); unit('weight', 453.59237, 'lb', 'lb lbs pounds libbre'); unit('weight', 28.349523125, 'oz', 'oz ounces once');
unit('data', 1, 'B', 'b bytes byte'); unit('data', 1024, 'KB', 'kb'); unit('data', 1024 ** 2, 'MB', 'mb mega'); unit('data', 1024 ** 3, 'GB', 'gb giga'); unit('data', 1024 ** 4, 'TB', 'tb tera');
unit('speed', 1 / 3.6, 'km/h', 'km/h kmh kph'); unit('speed', 0.44704, 'mph', 'mph'); unit('speed', 1, 'm/s', 'm/s'); unit('speed', 0.514444, 'knots', 'kn knots nodi');
unit('time', 1, 's', 's sec seconds secondi'); unit('time', 60, 'min', 'min minutes minuti'); unit('time', 3600, 'h', 'h hours hour ore ora'); unit('time', 86400, 'days', 'days day giorni giorno'); unit('time', 604800, 'weeks', 'weeks week settimane settimana');
unit('volume', 1, 'l', 'l liters litri litro'); unit('volume', 0.001, 'ml', 'ml'); unit('volume', 3.785411784, 'gal', 'gal gallons galloni');
unit('heat', 1, '°C', 'c °c celsius'); unit('heat', 2, '°F', 'f °f fahrenheit');

/** "10 km in miles", "5 gb in mb", "72 f in c". */
export function measure(text: string): { value: number; unit: string } | null {
  const m = /^(-?\d+(?:[.,]\d+)?)\s*(\S+)\s+(?:in|to|a|into)\s+(\S+)$/i.exec(text.trim());
  const from = m && UNITS[m[2].toLowerCase()], to = m && UNITS[m[3].toLowerCase()];
  if (!m || !from || !to || from[0] !== to[0] || from === to) return null;
  const n = Number(m[1].replace(',', '.'));
  const v = from[0] === 'heat' ? (from[1] === to[1] ? n : to[1] === 2 ? n * 1.8 + 32 : (n - 32) / 1.8) : (n * from[1]) / to[1];
  return { value: v, unit: to[2] };
}
export const said = (v: number): string => v.toLocaleString(LANG, { maximumFractionDigits: Math.abs(v) >= 100 ? 2 : 4, maximumSignificantDigits: Math.abs(v) < 0.01 ? 4 : undefined, useGrouping: true });

/** The other names people give to a tool. */
const NAMES: Partial<Record<ModuleId, string>> = {
  home: 'inizio start widgets', ai: 'chatbot assistente assistant intelligenza llm modello', analyzer: 'cpu gpu ram temperatura temperature hardware prestazioni performance benchmark specs',
  count: 'countdown conto rovescia timer eventi events compiti verifiche scuola school compleanni birthdays esami date', media: 'youtube tiktok instagram video audio mp3 scarica musica music song canzone',
  transfers: 'invia condividi send share upload link', imgworkshop: 'image picture foto photo sfondo background cutout ritaglia poster locandina filtri filter crop luce colori brightness contrasto modelli template volantino', converter: 'converti convert formato mp3 mp4 jpg png webp docx trasforma',
  compressor: 'comprimi compress riduci smaller zip archivio piccolo', 'images-pdf': 'pdf unisci merge split dividi ocr watermark filigrana scan firma firmare sign signature modulo form compila fill numera pagine password', security: 'lock blocca cifra encrypt nascondi censura redact protect proteggi',
  vault: 'password passwords cassaforte note documenti carta passaporto documents segreti', cleaner: 'pulisci pulizia clean cache spazio space temporary cestino', settings: 'impostazioni preferenze theme tema wallpaper appearance aspetto lingua',
  live: 'tv iptv canali channels televisione m3u', tempmail: 'email posta mail indirizzo address temporanea', tempnumber: 'sms telefono phone numero codice verifica', qr: 'qrcode codice barcode wifi scansiona', downloads: 'download scaricare file torrent coda queue',
};
/** One letter wrong, missing or too many: "converer", "vualt". Only from four letters on. */
export function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i += 1;
  if (a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i)) return true;
  return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
}
/** How well the words fit a tool: its name first, then its other names, then a slip of the finger. */
export function fits(q: string, label: string, id: ModuleId): number {
  const l = label.toLowerCase(), words = l.split(/\s+/), other = (NAMES[id] ?? '').split(' ');
  if (!q) return 1;
  if (l.startsWith(q)) return 6;
  if (words.some((w) => w.startsWith(q))) return 5;
  if (l.includes(q)) return 4;
  const said1 = q.split(/\s+/).filter((w) => w.length > 2);
  if (q.length > 2 && other.some((w) => w.startsWith(q))) return 3;
  if (said1.length > 1 && said1.filter((w) => other.includes(w) || words.includes(w)).length) return 2;
  return [...words, ...other].some((w) => near(q, w)) ? 2 : 0;
}

/** Tools opened lately, the last first: what an empty search shows on top. */
const KEY = 'nexus.lately';
export function lately(): ModuleId[] {
  try {
    const l = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(l) ? l.filter((x): x is ModuleId => typeof x === 'string').slice(0, 4) : [];
  } catch {
    return [];
  }
}
export function opened(id: ModuleId): void {
  if (id === 'home') return;
  try {
    localStorage.setItem(KEY, JSON.stringify([id, ...lately().filter((x) => x !== id)].slice(0, 4)));
  } catch {
    // Only a convenience.
  }
}
