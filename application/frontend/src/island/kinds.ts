import { ArrowDownToLine, Send, Bell, Bot, Check, CircleAlert, ClipboardCheck, ClipboardPaste, Globe, Hourglass, Info, KeyRound, Layers, Lock, Mail, MessageCircle, Minimize2, Moon, Power, RefreshCw, Sparkles, Timer, TriangleAlert, Tv, Brain, type LucideIcon } from 'lucide-react';
import type { KindRules, Tone } from './engine';

/**
 * How each kind of message looks and how much it matters. A new kind needs one
 * line, or none: "media.youtube.playlist" takes the look of "media.youtube", then
 * of "media", then the plain one. Answers are kept, so ten thousand different
 * names cost ten thousand short lookups once.
 */
export interface Kind extends KindRules {
  icon: LucideIcon;
  /** The two colours of its tile. */
  tint: [string, string];
}

const PLAIN: Kind = { icon: Bell, tint: ['#8d99b3', '#4e5a73'] };
const kinds = new Map<string, Kind>([
  ['transfers', {icon:Send,tint:['#5896fc','#4056a4']}],
  ['media', { icon: Globe, tint: ['#ff7468', '#d9273c'] }],
  ['downloads', { icon: ArrowDownToLine, tint: ['#4bcab5', '#0f8878'] }],
  ['converter', { icon: RefreshCw, tint: ['#ffab4a', '#dc6c06'] }],
  ['compressor', { icon: Minimize2, tint: ['#ffc93a', '#c98500'] }],
  ['count', { icon: Hourglass, tint: ['#ff9a6b', '#d2456a'] }],
  ['live', { icon: Tv, tint: ['#8a90a5', '#3f4560'] }],
  ['cleaner', { icon: Sparkles, tint: ['#45cee2', '#0c8bab'] }],
  ['ai', { icon: Bot, tint: ['#c07bff', '#6a4df0'] }],
  ['agents', { icon: Brain, tint: ['#7f8cff', '#4b3fd6'], tone: 'good' }],
  ['mail', { icon: Mail, tint: ['#55bcff', '#0b80d8'], ttl: 4800 }],
  ['code', { icon: KeyRound, tint: ['#ffb84d', '#d1620c'], ttl: 18000, priority: 3 }],
  ['sms', { icon: MessageCircle, tint: ['#64d873', '#1e9439'], ttl: 4800 }],
  ['vault', { icon: Lock, tint: ['#8289f7', '#4a45c6'], priority: 2 }],
  ['clipboard', { icon: ClipboardCheck, tint: ['#ffb84d', '#c96a08'], priority: 2 }],
  ['pasteboard', { icon: ClipboardPaste, tint: ['#7fb2ff', '#3a63d8'], priority: 0 }],
  ['power', { icon: Moon, tint: ['#8f86ff', '#4636c9'], priority: 3 }],
  ['power.off', { icon: Power, tint: ['#ff8f7d', '#c8374a'], priority: 3 }],
  ['timer', { icon: Timer, tint: ['#ffa53d', '#d96200'], priority: 2 }],
  ['digest', { icon: Layers, tint: ['#8d99b3', '#4e5a73'], ttl: 3200 }],
  ['done', { icon: Check, tint: ['#4fd97f', '#15923f'], tone: 'good' }],
  ['note', { icon: Info, tint: ['#5aa9ff', '#1f6fe5'] }],
  ['warning', { icon: TriangleAlert, tint: ['#ffc046', '#cf7c00'], tone: 'warn', priority: 2, ttl: 5200 }],
  ['error', { icon: CircleAlert, tint: ['#ff7a70', '#d32f2f'], tone: 'bad', priority: 2, ttl: 6000 }],
]);
const known = new Map<string, Kind>();

/** Adds a kind, or changes one. */
export function defineKind(name: string, look: Partial<Kind>): void {
  kinds.set(name, { ...kindOf(name), ...look });
  known.clear();
}

export function kindOf(name: string): Kind {
  const had = known.get(name);
  if (had) return had;
  let at = name;
  let found = kinds.get(at);
  while (!found && at.includes('.')) {
    at = at.slice(0, at.lastIndexOf('.'));
    found = kinds.get(at);
  }
  const k = found ?? PLAIN;
  if (known.size > 4096) known.clear();
  known.set(name, k);
  return k;
}

export const TONE_ICON: Record<Tone, LucideIcon | null> = { info: null, good: Check, warn: TriangleAlert, bad: CircleAlert };
