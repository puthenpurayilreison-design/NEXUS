/** Reads a text aloud with the voices of this computer. One at a time, and it stops when the page it belongs to closes. */
import { useSyncExternalStore } from 'react';

const WORDS: Record<string, string> = {
  it: ' il la che di è un una per non sono con del della nel gli le ',
  en: ' the of and to is that for with are this it was not you ',
  fr: ' le la les des est une dans pour que qui pas avec sur ',
  es: ' el la los las que es una por para con del se no ',
  de: ' der die das und ist nicht ein eine mit für auf den ',
};
/** The language of a text by its small words; the one of the program when nothing says it. */
export function languageOf(text: string): string {
  const words = text.toLowerCase().slice(0, 6000).split(/[^\p{L}]+/u);
  let best = '', most = 0;
  for (const [l, list] of Object.entries(WORDS)) {
    const n = words.filter((w) => w && list.includes(` ${w} `)).length;
    if (n > most) { best = l; most = n; }
  }
  return best || document.documentElement.lang.slice(0, 2) || 'en';
}

let now: string | null = null;
const all = new Set<() => void>();
const set = (id: string | null) => { now = id; all.forEach((f) => f()); };
const can = () => typeof window !== 'undefined' && 'speechSynthesis' in window;

/** What is meant to be heard: no signs, no code, no addresses. */
const heard = (t: string) => t
  .replace(/```[\s\S]*?(```|$)/g, ' ')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/https?:\/\/\S+/g, ' ')
  .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, ' ')
  .replace(/[*_`#>|~]+/g, ' ')
  .replace(/_{2,}/g, ' … ')
  .replace(/[ \t]+/g, ' ')
  .trim();
/** Whole sentences: some voices stop by themselves in the middle of a long text. */
const parts = (t: string) => (t.match(/[^.!?\n]+[.!?]*\s*|\n+/g) ?? []).map((s) => s.trim()).filter(Boolean).flatMap((s) => s.match(/.{1,220}(\s|$)|.{1,220}/g) ?? []);

async function voices(): Promise<SpeechSynthesisVoice[]> {
  const have = speechSynthesis.getVoices();
  if (have.length) return have;
  // The list comes a moment later the first time.
  return new Promise((done) => {
    const t = window.setTimeout(() => done(speechSynthesis.getVoices()), 1200);
    speechSynthesis.addEventListener('voiceschanged', () => { window.clearTimeout(t); done(speechSynthesis.getVoices()); }, { once: true });
  });
}

export function hush(): void {
  if (now === null) return;
  set(null);
  if (can()) speechSynthesis.cancel();
}
/** Reads it, or stops if it is being read. The answer is the reason when it cannot. */
export async function speak(id: string, text: string, lang = languageOf(text)): Promise<string | null> {
  if (now === id) { hush(); return null; }
  hush();
  if (!can()) return 'This window cannot read aloud.';
  const list = parts(heard(text));
  if (!list.length) return 'There is nothing to read aloud here.';
  const have = await voices();
  const mine = have.filter((v) => v.lang.toLowerCase().startsWith(lang));
  if (!have.length) return 'This computer has no voices. Windows adds them in Settings › Time & language › Speech.';
  if (!mine.length) return `This computer has no voice for this language (${lang}). Windows adds one in Settings › Time & language › Speech.`;
  const voice = mine.find((v) => /natural/i.test(v.name)) ?? mine.find((v) => v.localService) ?? mine[0];
  set(id);
  list.forEach((s, i) => {
    const u = new SpeechSynthesisUtterance(s);
    u.voice = voice;
    u.lang = voice.lang;
    if (i === list.length - 1) u.onend = () => { if (now === id) set(null); };
    u.onerror = () => { if (now === id) set(null); };
    speechSynthesis.speak(u);
  });
  return null;
}
export const useSpeaking = (): string | null => useSyncExternalStore((f) => { all.add(f); return () => all.delete(f); }, () => now);
