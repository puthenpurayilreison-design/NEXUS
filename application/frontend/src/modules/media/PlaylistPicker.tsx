import React, { useMemo, useState } from 'react';
import { Check, LayoutGrid, List, Search } from 'lucide-react';
import type { MediaHistoryEntry, MediaMetadata } from '../../types/nexus';
import { formatClock } from '../../api/client';
import { GlassButton, SegmentedGlassBar } from '../../components/GlassUI';
import { ProgressRing } from '../../components/motionKit';
import { Cover } from './Cover';
import { isActive, measured, type Mode } from './model';

const kindOf = (t: string): Mode => (t === 'image' ? 'image' : t === 'audio' ? 'audio' : 'video');

/** Every item of a playlist, or every picture of a page. */
export const PlaylistPicker: React.FC<{
  meta: MediaMetadata;
  picked: Set<number>;
  onPicked: (p: Set<number>) => void;
  summary: (secs: number) => string;
  jobs: MediaHistoryEntry[];
}> = ({ meta, picked, onPicked, summary, jobs }) => {
  const [view, setView] = useState<'list' | 'grid'>(() => (meta.collection_items.every((c) => c.media_type === 'image') ? 'grid' : 'list'));
  const [find, setFind] = useState('');
  const [last, setLast] = useState<number | null>(null);
  const q = find.trim().toLowerCase();
  const items = useMemo(
    () => (q ? meta.collection_items.filter((i) => i.title.toLowerCase().includes(q) || i.author?.toLowerCase().includes(q)) : meta.collection_items),
    [meta.collection_items, q]
  );
  const secs = meta.collection_items.reduce((a, i) => a + (picked.has(i.index) ? (i.duration_secs ?? 0) : 0), 0);
  const hidden = (meta.collection_total ?? 0) - meta.collection_items.length;
  const byUrl = new Map(jobs.map((j) => [j.source_url, j]));

  const toggle = (index: number, range: boolean) => {
    const next = new Set(picked);
    const on = !picked.has(index);
    const order = items.map((i) => i.index);
    const a = last === null ? -1 : order.indexOf(last);
    const b = order.indexOf(index);
    // Shift fills the gap, as in a file list.
    const touched = range && a >= 0 ? order.slice(Math.min(a, b), Math.max(a, b) + 1) : [index];
    touched.forEach((i) => (on ? next.add(i) : next.delete(i)));
    setLast(index);
    onPicked(next);
  };

  return (
    <div className="md-list" data-testid="playlist-picker-panel">
      <div className="md-list-bar">
        <span data-testid="playlist-selection-count" className="md-list-count">
          {picked.size} of {meta.collection_items.length} selected
          {secs > 0 && <small>{summary(secs)}</small>}
        </span>
        {meta.collection_items.length > 7 && (
          <label className="nx-field md-find">
            <Search className="w-4 h-4" />
            <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find in this list" aria-label="Find in this list" />
          </label>
        )}
        <GlassButton
          size="sm"
          variant="ghost"
          testId="playlist-select-all-btn"
          onClick={() => onPicked(new Set([...picked, ...items.map((i) => i.index)]))}
        >
          Select all
        </GlassButton>
        <GlassButton
          size="sm"
          variant="ghost"
          testId="playlist-deselect-all-btn"
          onClick={() => {
            const shown = new Set(items.map((i) => i.index));
            onPicked(new Set([...picked].filter((i) => !shown.has(i))));
          }}
        >
          Select none
        </GlassButton>
        <SegmentedGlassBar<'list' | 'grid'>
          layoutId="media-playlist-view-seg"
          size="xs"
          ariaLabel="View"
          value={view}
          onChange={setView}
          options={[
            { id: 'list', label: '', icon: <List className="w-4 h-4" />, title: 'List', testId: 'media-playlist-view-list' },
            { id: 'grid', label: '', icon: <LayoutGrid className="w-4 h-4" />, title: 'Grid', testId: 'media-playlist-view-grid' },
          ]}
        />
      </div>
      <ul className="md-items" data-view={view}>
        {items.map((item) => {
          const on = picked.has(item.index);
          const job = byUrl.get(item.media_url);
          return (
            <li key={item.index}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                data-testid={`playlist-item-${item.index}`}
                className="md-item"
                onClick={(e) => toggle(item.index, e.shiftKey)}
              >
                <span className="md-item-art">
                  <Cover url={item.thumbnail_url} kind={kindOf(item.media_type)} />
                  {item.duration_secs ? <small>{formatClock(item.duration_secs)}</small> : null}
                </span>
                <span className="md-item-text">
                  <strong>{item.title}</strong>
                  {item.author && <small>{item.author}</small>}
                </span>
                {job && isActive(job) ? (
                  <ProgressRing value={job.status === 'queued' ? 0 : measured(job)} size={22} stroke={2.5} />
                ) : (
                  <span className="md-check" data-on={on}>
                    {on && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                  </span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {items.length === 0 && <p className="md-list-note">No item matches.</p>}
      {hidden > 0 && (
        <p className="md-list-note">
          This list has {meta.collection_total} items. NEXUS shows the first {meta.collection_items.length}.
        </p>
      )}
    </div>
  );
};
