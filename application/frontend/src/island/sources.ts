import { useEffect, useRef } from 'react';
import { formatEta, formatSpeed, getFileUrl } from '../api/client';
import { cancelActivity, phaseLabel, subscribeSettled, useActivity, type ActivityItem, type SettledItem } from '../state/activity';
import type { ModuleId } from '../types/nexus';
import { island } from './index';

/** What NEXUS itself tells the island: work that goes on, its end, the AI, the clipboard. */

const SAID: Record<SettledItem['status'], { title: string; tone: 'good' | 'bad' | 'info' }> = {
  completed: { title: 'Finished', tone: 'good' },
  failed: { title: 'Could not finish', tone: 'bad' },
  cancelled: { title: 'Stopped', tone: 'info' },
  removed: { title: 'Removed', tone: 'info' },
};

/** The copy on disk, or the address of the site asked for by the engine. */
const picture = (i: ActivityItem): string | null =>
  i.cover_path ? getFileUrl(i.cover_path, true) : i.thumbnail_url && /^https?:/i.test(i.thumbnail_url) ? `./api/live/logo?url=${encodeURIComponent(i.thumbnail_url)}` : null;

const detail = (i: ActivityItem): string => {
  if (i.status === 'waiting') return 'Waiting for its turn';
  return [phaseLabel(i.phase), i.eta_secs ? `${formatEta(i.eta_secs)} left` : ''].filter(Boolean).join(', ');
};

export function useIslandSources({ on, writing, page, clipboard, wipeClipboard, go }: { on: boolean; writing: boolean; page: ModuleId; clipboard: { until: number; span: number } | null; wipeClipboard: () => void; go: (m: ModuleId) => void }): void {
  const { items, ready } = useActivity();
  const seen = useRef(new Map<string, string | null>());
  const first = useRef(true);
  const open = useRef(go);
  open.current = go;
  const wipe = useRef(wipeClipboard);
  wipe.current = wipeClipboard;

  useEffect(() => {
    if (!on) { island.clear(); seen.current.clear(); first.current = true; }
  }, [on]);

  useEffect(() => {
    if (!on || !ready) return;
    const now = new Set(items.map((i) => i.id));
    for (const i of items) {
      const image = picture(i);
      const id = `work:${i.id}`;
      // Work that was already there when NEXUS opened is not news.
      if (!seen.current.has(i.id) && !first.current) island.alert({ id: `${id}:start`, kind: `${i.module}.start`, title: i.status === 'waiting' ? 'In the queue' : 'Started', text: i.title, image, ttl: 1900, priority: 0 });
      seen.current.set(i.id, image ?? seen.current.get(i.id) ?? null);
      island.update({
        id,
        kind: i.module,
        title: i.title,
        text: detail(i),
        value: i.speed_bps ? formatSpeed(i.speed_bps) : undefined,
        progress: i.status === 'waiting' ? 0 : i.progress_pct,
        image,
        priority: i.status === 'waiting' ? 0 : 1,
        open: () => open.current(i.module),
        actions: i.can_cancel ? [{ label: 'Stop', danger: true, run: () => void cancelActivity(i).catch(() => undefined) }] : undefined,
      });
    }
    for (const id of seen.current.keys()) if (!now.has(id)) island.end(`work:${id}`);
    first.current = false;
  }, [items, ready, on]);

  useEffect(() => {
    if (!on) return undefined;
    return subscribeSettled((s) => {
      const said = SAID[s.status];
      island.dismiss(`work:${s.id}:start`);
      island.end(`work:${s.id}`, { kind: `${s.module}.end`, title: said.title, text: s.error && s.status === 'failed' ? `${s.title}. ${s.error}` : s.title, tone: said.tone, image: seen.current.get(s.id), ttl: s.status === 'failed' ? 6000 : 3000, open: () => open.current(s.module) });
      seen.current.delete(s.id);
    });
  }, [on]);

  // An answer that is being written while another page is open.
  useEffect(() => {
    if (on && writing && page !== 'ai') island.update({ id: 'ai', kind: 'ai', title: 'Writing an answer', progress: null, open: () => open.current('ai') });
    else island.end('ai');
  }, [on, writing, page]);
  const wrote = useRef(writing);
  useEffect(() => {
    if (on && wrote.current && !writing && page !== 'ai') island.alert({ id: 'ai:end', kind: 'ai.end', title: 'The answer is ready', tone: 'good', open: () => open.current('ai') });
    wrote.current = writing;
  }, [on, writing, page]);

  const until = clipboard?.until;
  const span = clipboard?.span;
  useEffect(() => {
    if (on && until) island.update({ id: 'clipboard', kind: 'clipboard', title: 'Clipboard holds a secret', text: 'Cleared when the time is up', until, span, actions: [{ label: 'Clear now', run: () => wipe.current() }], open: () => wipe.current() });
    else island.end('clipboard');
  }, [on, until, span]);
}
