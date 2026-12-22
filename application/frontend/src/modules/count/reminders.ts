/** NX COUNT: tells the reminders. The engine keeps which ones were told; this only asks at the right time. */
import { useEffect } from 'react';
import { nexusRpc } from '../../api/client';
import { island } from '../../island';
import { COUNTS_CHANGED, type Category } from './model';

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

export function useCountReminders(on: boolean, open: () => void, stored: () => void): void {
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
        for (const n of r.news.slice(0, 3)) island.alert({ id: `count:${n.id}`, kind: 'count', title: n.title, text: n.text, ttl: 9000, open });
        const prefs = (await nexusRpc<{ prefs: { system: boolean } }>('count_list')).prefs;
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
}
