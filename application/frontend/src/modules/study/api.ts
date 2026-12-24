/** Study: what a set and a question are (engine: study/mod.rs), and what the page asks. */
import { nexusRpc } from '../../api/client';

export interface StudySet {
  id: string;
  title: string;
  subject: string;
  lang: string;
  topic: boolean;
  exam: string | null;
  state: 'making' | 'ready' | 'stopped';
  said: string | null;
  parts: number;
  part: number;
  made_at: string;
  cards: number;
  due: number;
  fresh: number;
  /** About how much is known today, 0 to 1. */
  known: number;
}
export interface StudyCard {
  id: string;
  set_id: string;
  kind: 'ai' | 'own' | 'term' | 'list' | 'gap';
  question: string;
  answer: string;
  simple: string;
  quote: string;
  due: string | null;
  last: string | null;
  times: number;
  slips: number;
  grade: number | null;
  known: number;
}
export interface Today { due: number; answered: number; days: number; tests: { id: string; title: string; exam: string; known: number }[] }
export interface Verdict { verdict: 'right' | 'partly' | 'wrong' | 'unknown'; say: string; missing: string[]; by: 'ai' | 'words' | 'you'; note?: string | null }
export interface Graded { log: number; due: string; wait: number; grade: number }
export interface FromFile { text: string; words: number; picture: boolean; scan: boolean; cards: { question: string; answer: string; simple: string; quote: string; kind: string }[]; note: string | null }

export const listSets = () => nexusRpc<{ sets: StudySet[]; today: Today }>('study_list');
export const openSet = (id: string) => nexusRpc<{ set: StudySet; cards: StudyCard[]; ahead: number[] }>('study_open', { id });

const DAY = 86_400_000;
export const daysTo = (day: string): number => { const [y, m, d] = day.split('-').map(Number), n = new Date(); return Math.round((Date.UTC(y, m - 1, d) - Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())) / DAY); };
/** Today, tomorrow, in 5 days. */
export const inDays = (n: number): string => n <= 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`;
export const many = (n: number, one: string, more = `${one}s`): string => `${n} ${n === 1 ? one : more}`;

const TINTS = ['#0a84ff', '#30b0c7', '#34c759', '#ff9f0a', '#ff6b57', '#ff5c8a', '#bf5af2', '#7a78ff'];
const nameOf = (s: Pick<StudySet, 'subject' | 'title'>) => (s.subject || s.title).trim().toLowerCase();
/** The same subject has the same colour everywhere, and two subjects have two, as long as there are enough. */
export function tintsOf(sets: StudySet[]): (s: Pick<StudySet, 'subject' | 'title'>) => string {
  const has = new Map<string, string>();
  for (const s of [...sets].sort((a, b) => a.made_at.localeCompare(b.made_at))) {
    const name = nameOf(s);
    if (has.has(name)) continue;
    let h = 0;
    for (const c of name) h = (h * 31 + c.codePointAt(0)!) >>> 0;
    const used = new Set(has.values()), free = TINTS.filter((t) => !used.has(t)), from = free.length ? free : TINTS;
    has.set(name, from[h % from.length]);
  }
  return (s) => has.get(nameOf(s)) ?? TINTS[0];
}
