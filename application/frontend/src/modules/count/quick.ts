/** NX COUNT: a countdown out of one line: "Lisbon 14 Jan 7:40", "esame tra 5 giorni", "Sofia's birthday 21/6". English and Italian. */
import type { Category } from './model';

export interface Quick {
  title: string;
  date: string;
  time: string | null;
  category: Category;
}
const MONTHS = ['jan|gen', 'feb', 'mar', 'apr', 'may|mag', 'jun|giu', 'jul|lug', 'aug|ago', 'sep|set', 'oct|ott', 'nov', 'dec|dic'];
const FULL = 'january|february|march|april|may|june|july|august|september|october|november|december|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec|gen|mag|giu|lug|ago|set|ott|dic';
const DAYS = ['sunday|domenica', 'monday|luned[iì]', 'tuesday|marted[iì]', 'wednesday|mercoled[iì]', 'thursday|gioved[iì]', 'friday|venerd[iì]', 'saturday|sabato'];
const KINDS: [Category, RegExp][] = [
  ['school', /\b(school|exam|test|lessons?|homework|scuola|esame|verifica|interrogazione|compiti|lezioni|gita|ricreazione|vacanze di (natale|pasqua))\b/i],
  ['birthday', /\b(birthday|bday|compleanno)\b/i],
  ['anniversary', /\b(anniversary|anniversario)\b/i],
  ['movie', /\b(movie|film|cinema)\b/i],
  ['travel', /\b(trip|flight|travel|holidays?|vacation|train|viaggio|volo|vacanz[ae]|treno|partenza)\b/i],
];
/** What a name is about: "Verifica di storia" is school. */
export const kindOf = (title: string): Category => KINDS.find(([, re]) => re.test(title))?.[0] ?? 'personal';
const iso = (d: Date) => `${String(d.getFullYear()).padStart(4, '0')}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export function quick(text: string, now = new Date()): Quick | null {
  let rest = ` ${text.replace(/\s+/g, ' ').trim()} `;
  const take = (re: RegExp): RegExpExecArray | null => {
    const m = re.exec(rest);
    if (m) rest = `${rest.slice(0, m.index)} ${rest.slice(m.index + m[0].length)}`;
    return m;
  };
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (n: number) => new Date(today.getFullYear(), today.getMonth(), today.getDate() + n);
  /** A day that does not exist gives nothing; without a year, the next time it comes. */
  const on = (d: number, m: number, year?: string): Date | null => {
    const y = year ? Number(year.length === 2 ? `20${year}` : year) : today.getFullYear();
    const real = (yy: number) => { const x = new Date(yy, m, d); return x.getMonth() === m && x.getDate() === d ? x : null; };
    const at = real(y);
    if (year) return at;
    if (at && at >= today) return at;
    for (let i = 1; i <= 8; i += 1) { const x = real(y + i); if (x) return x; }
    return null;
  };
  let date: Date | null = null;
  let m = take(/\s(\d{4})-(\d{1,2})-(\d{1,2})(?=\s)/);
  if (m) date = on(Number(m[3]), Number(m[2]) - 1, m[1]);
  if (!m && (m = take(new RegExp(`\\s(?:on |il )?(\\d{1,2})(?:st|nd|rd|th|°)? (?:of |di )?(${FULL})\\.?(?: (\\d{4}))?(?=[\\s,])`, 'i')))) date = on(Number(m[1]), MONTHS.findIndex((x) => new RegExp(`^(${x})`, 'i').test(m![2])), m[3]);
  if (!m && (m = take(new RegExp(`\\s(?:on )?(${FULL})\\.? (\\d{1,2})(?:st|nd|rd|th)?(?:,? (\\d{4}))?(?=[\\s,])`, 'i')))) date = on(Number(m[2]), MONTHS.findIndex((x) => new RegExp(`^(${x})`, 'i').test(m![1])), m[3]);
  if (!m && (m = take(/\s(?:on |il )?(\d{1,2})\/(0?[1-9]|1[0-2])(?:\/(\d{4}|\d{2}))?(?=\s)/i))) date = on(Number(m[1]), Number(m[2]) - 1, m[3]);
  if (!m && (m = take(/\s(?:in|tra|fra) (\d{1,4}) (days?|giorn[oi]|weeks?|settiman[ae]|months?|mes[ei])(?=\s)/i))) {
    const n = Number(m[1]);
    date = /^[dg]/i.test(m[2]) ? plus(n) : /^[ws]/i.test(m[2]) ? plus(n * 7) : new Date(today.getFullYear(), today.getMonth() + n, Math.min(today.getDate(), new Date(today.getFullYear(), today.getMonth() + n + 1, 0).getDate()));
  }
  if (!m && (m = take(/\s(tomorrow|domani)(?=\s)/i))) date = plus(1);
  if (!m && (m = take(/\s(today|oggi|tonight|stasera)(?=\s)/i))) date = plus(0);
  if (!m) for (let i = 0; i < 7 && !m; i += 1) if ((m = take(new RegExp(`\\s(?:on |next )?(${DAYS[i]})(?=\\s)`, 'i')))) date = plus((i - today.getDay() + 7) % 7 || 7);
  // 20.30 is an hour where a day is already there, 21.6 a day where it is not.
  if (!m && (m = take(/\s(?:on |il )?(\d{1,2})\.(0?[1-9]|1[0-2])(?:\.(\d{4}|\d{2}))?(?=\s)/i))) date = on(Number(m[1]), Number(m[2]) - 1, m[3]);
  if (!date) return null;
  let time: string | null = null;
  const t = take(/\s(?:at |alle |ore |h )?(\d{1,2})[:.](\d{2})(?: ?(am|pm))?(?=\s)/i) ?? take(/\s(?:at |alle |ore )?(\d{1,2})()(?: ?(am|pm))(?=\s)/i) ?? take(/\s(?:at |alle |ore )(\d{1,2})()()(?=\s)/i);
  if (t) {
    let h = Number(t[1]);
    if (/pm/i.test(t[3] ?? '') && h < 12) h += 12;
    if (/am/i.test(t[3] ?? '') && h === 12) h = 0;
    const min = Number(t[2] || 0);
    if (h > 23 || min > 59) return null;
    time = `${String(h).padStart(2, '0')}:${String(min).padStart(2, '0')}`;
  }
  const title = rest.replace(/\s+/g, ' ').replace(/^[\s,;:–-]+|[\s,;:–-]+$/g, '').replace(/\s(on|at|il|alle|the)$/i, '').trim();
  if (!title) return null;
  return { title: title[0].toUpperCase() + title.slice(1), date: iso(date), time, category: kindOf(title) };
}
