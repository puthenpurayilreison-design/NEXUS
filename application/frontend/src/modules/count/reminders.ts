/** NX COUNT: tells the reminders. The engine keeps which ones were told; this only asks at the right time. */
import { useEffect } from 'react';
import { nexusRpc } from '../../api/client';
import { island } from '../../island';
import { finishBig } from '../../utils/finish';
import { COUNTS_CHANGED, everySecond, labelOf, type Category, type Count } from './model';

interface News {
  id: string;
  title: string;
  text: string;
  category: Category;
  reached: boolean;
}

export type SystemState = 'on' | 'ask' | 'blocked' | 'none';
/** What the system itself answers, not what we would like. */
export const systemState = (): SystemState => (!('Notification' in window) ? 'none' : Notification.permission === 'granted' ? 'on' : Notification.permission === 'denied' ? 'blocked' : 'ask');

/** Resolves to true only when the system says that it showed it. */
export const tellSystem = (title: string, body: string): Promise<boolean> =>
  new Promise((done) => {
    if (systemState() !== 'on') return done(false);
    try {
      const n = new Notification(title, { body, tag: `nx-count:${title}` });
      n.onshow = () => done(true);
      n.onerror = () => done(false);
      n.onclick = () => window.focus();
      window.setTimeout(() => done(false), 4000);
    } catch {
      done(false);
    }
    return undefined;
  });

const HOUR = 3_600_000;
const told = new Set<string>();
/** The whole window, once for each moment. What comes from the vault (a card that expires) is no feast. */
function celebrate(c: Count, open: (id: string) => void): void {
  const mark = `${c.id}:${c.target_ms}`;
  if (c.from_vault || told.has(mark)) return;
  told.add(mark);
  // Opened large it has its own confetti.
  if (document.querySelector('[data-testid="count-immersive"]')) return;
  finishBig({ title: c.title, text: c.category === 'birthday' ? 'Happy birthday!' : 'The day has come', open: () => open(c.id) });
}

export function useCountReminders(on: boolean, live: boolean, open: (id: string) => void, stored: () => void): void {
  useEffect(() => {
    let next: number | null = 0;
    let busy = false;
    let gone = false;
    const look = async () => {
      if (busy || next === null || Date.now() < next) return;
      busy = true;
      try {
        const r = await nexusRpc<{ news: News[]; next_ms: number | null }>('count_tick');
        next = r.next_ms;
        if (gone || !r.news?.length) return;
        stored();
        if (!on) return;
        for (const n of r.news.slice(0, 3)) island.alert({ id: `count:${n.id}`, kind: 'count', title: n.title, text: n.text, ttl: 9000, open: () => open(n.id), actions: [{ label: 'Open', run: () => open(n.id) }] });
        const { prefs, counts } = await nexusRpc<{ prefs: { system: boolean }; counts: Count[] }>('count_list');
        for (const n of r.news.filter((x) => x.reached)) {
          const c = counts.find((x) => x.id === n.id);
          // Only while it is still that moment, not what was missed days ago.
          if (c && Date.now() - c.target_ms < 600_000) celebrate(c, open);
        }
        if (prefs.system) for (const n of r.news.slice(0, 3)) void tellSystem(n.title, n.text);
      } catch {
        // The engine is not there yet: again at the next look.
        next = Date.now() + 60_000;
      } finally {
        busy = false;
      }
    };
    const again = () => {
      next = 0;
      void look();
    };
    void look();
    const t = window.setInterval(() => void look(), 15_000);
    window.addEventListener(COUNTS_CHANGED, again);
    return () => {
      gone = true;
      window.clearInterval(t);
      window.removeEventListener(COUNTS_CHANGED, again);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [on]);

  // The last hour of a countdown goes on in the island, and grows in its last minute.
  useEffect(() => {
    if (!live) return undefined;
    let gone = false;
    let list: Count[] = [];
    const shown = new Set<string>();
    const show = () => {
      const now = Date.now();
      for (const c of list) {
        const id = `count:live:${c.id}`, left = c.target_ms - now;
        if (c.time && !c.from_vault && left > 0 && left <= HOUR) {
          if (shown.has(id)) continue;
          shown.add(id);
          if (left > 0) window.setTimeout(() => !gone && celebrate(c, open), left);
          island.update({ id, kind: 'count', title: c.title, text: [labelOf(c.category), c.place].filter(Boolean).join(', '), until: c.target_ms, span: HOUR, open: () => open(c.id) });
        } else if (shown.delete(id)) island.end(id, left <= 0 && left > -5000 ? { id: `count:${c.id}`, kind: 'count', title: c.title, text: 'It is now', ttl: 9000, open: () => open(c.id) } : undefined);
      }
      for (const id of [...shown]) if (!list.some((c) => `count:live:${c.id}` === id)) { shown.delete(id); island.end(id); }
    };
    const load = () => nexusRpc<{ counts: Count[] }>('count_list').then((r) => { if (!gone) { list = r.counts; show(); } }, () => undefined);
    const changed = () => {
      // The same countdown with another hour begins again.
      for (const id of shown) island.end(id);
      shown.clear();
      void load();
    };
    void load();
    const stop = everySecond(show);
    // One that comes back has a new moment after each.
    const again = window.setInterval(() => void load(), 60_000);
    window.addEventListener(COUNTS_CHANGED, changed);
    return () => {
      gone = true;
      stop();
      window.clearInterval(again);
      window.removeEventListener(COUNTS_CHANGED, changed);
      for (const id of shown) island.end(id);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live]);
}
