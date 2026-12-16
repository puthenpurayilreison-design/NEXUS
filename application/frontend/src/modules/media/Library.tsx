import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Film, Image as ImageIcon, LibraryBig, Music, Play, Search } from 'lucide-react';
import type { MediaHistoryEntry } from '../../types/nexus';
import { formatBytes, formatClock } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { detectMediaPlatform } from '../../utils/platformDetect';
import { isMotionDisabled } from '../../utils/motion';
import { again, entryActions, type Notify } from './actions';
import { Cover } from './Cover';
import { entryKind, explain, groupByTime, isActive, type Fix, type Mode } from './model';
import { clearMedia, type MediaSnapshot } from './mediaStore';
import { JobRow } from './QueuePanel';
import { SuppliedPlatformLogo } from './StageScene';

type Filter = 'all' | Mode;
type Sort = 'new' | 'size' | 'name';

const Tile: React.FC<{
  e: MediaHistoryEntry;
  marked: boolean;
  onOpen: (e: MediaHistoryEntry) => void;
  onDelete: (e: MediaHistoryEntry) => void;
  notify: Notify;
}> = React.memo(({ e, marked, onOpen, onDelete, notify }) => {
  const kind = entryKind(e);
  const platform = detectMediaPlatform(e.source_url);
  const gone = e.file_missing === true;
  const facts = [e.quality, e.size_bytes ? formatBytes(e.size_bytes) : ''].filter(Boolean).join(', ');
  return (
    <li className="md-tile" data-gone={gone} data-marked={marked} data-testid={`media-library-${e.id}`}>
      <button type="button" className="md-tile-art" data-kind={kind} onClick={() => (gone ? again(e, notify) : onOpen(e))} aria-label={gone ? `Download ${e.title} again` : `Open ${e.title}`}>
        {kind === 'audio' && (
          <span className="md-tile-back" aria-hidden="true">
            <Cover path={e.cover_path} url={e.thumbnail_url} kind={kind} />
          </span>
        )}
        <Cover path={e.cover_path} url={e.thumbnail_url} kind={kind} className="md-tile-img" />
        <span className="md-tile-play">
          <Play className="w-5 h-5" fill="currentColor" strokeWidth={0} />
        </span>
        {e.duration_secs ? <small className="md-tile-time">{formatClock(e.duration_secs)}</small> : null}
      </button>
      <div className="md-tile-text">
        <span className="min-w-0">
          <strong title={e.title}>{e.title}</strong>
          <small title={e.stream_info ?? undefined}>
            {platform && <SuppliedPlatformLogo platform={platform} size={13} />}
            <span>{gone ? 'Moved or deleted' : facts}</span>
          </small>
        </span>
        <ActionMenu label={`More for ${e.title}`} actions={entryActions(e, notify, onDelete)} />
      </div>
    </li>
  );
});
Tile.displayName = 'Tile';

/** The last things saved, in one row, under an empty link field. */
export const RecentRow: React.FC<{
  entries: MediaHistoryEntry[];
  onOpen: (e: MediaHistoryEntry) => void;
  onDelete: (e: MediaHistoryEntry) => void;
  onAll: () => void;
  notify: Notify;
}> = ({ entries, onOpen, onDelete, onAll, notify }) => (
  <section className="md-recent" aria-label="Recently saved" data-testid="media-recent">
    <div className="md-recent-head">
      <h3>Recently saved</h3>
      <GlassButton size="sm" variant="ghost" onClick={onAll}>
        Open the library
      </GlassButton>
    </div>
    <ul className="md-shelf">
      {entries.map((e) => (
        <Tile key={e.id} e={e} marked={false} onOpen={onOpen} onDelete={onDelete} notify={notify} />
      ))}
    </ul>
  </section>
);

/** Everything saved so far, as covers. */
export const Library: React.FC<{
  store: MediaSnapshot;
  /** Entry to bring into view, when the search asked for it. */
  mark: string | null;
  onOpen: (e: MediaHistoryEntry) => void;
  onDelete: (e: MediaHistoryEntry) => void;
  onFix: (f: Fix) => void;
  onStart: () => void;
  notify: Notify;
}> = ({ store, mark, onOpen, onDelete, onFix, onStart, notify }) => {
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<Sort>('new');
  const [find, setFind] = useState('');
  const [clearing, setClearing] = useState(false);
  const q = useDeferredValue(find.trim().toLowerCase());
  const root = useRef<HTMLDivElement>(null);
  const still = isMotionDisabled();

  const done = useMemo(() => store.history.filter((e) => e.status === 'completed'), [store.history]);
  const problems = useMemo(() => store.history.filter((e) => e.status === 'failed'), [store.history]);
  const kinds = useMemo(() => new Set(done.map(entryKind)), [done]);
  const total = done.reduce((a, e) => a + (e.file_missing ? 0 : (e.size_bytes ?? 0)), 0);

  const shown = useMemo(() => {
    const list = done.filter(
      (e) =>
        (filter === 'all' || entryKind(e) === filter) &&
        (!q || [e.title, e.author, e.platform].some((t) => t?.toLowerCase().includes(q)))
    );
    if (sort === 'size') return [...list].sort((a, b) => (b.size_bytes ?? 0) - (a.size_bytes ?? 0));
    if (sort === 'name') return [...list].sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }));
    return [...list].sort((a, b) => (b.completed_at || b.created_at).localeCompare(a.completed_at || a.created_at));
  }, [done, filter, q, sort]);
  const groups = sort === 'new' ? groupByTime(shown) : [{ title: '', items: shown }];

  useEffect(() => {
    if (!mark) return;
    setFilter('all');
    setFind('');
    window.setTimeout(() => root.current?.querySelector(`[data-testid="media-library-${CSS.escape(mark)}"]`)?.scrollIntoView({ block: 'center' }), 60);
  }, [mark]);

  if (!store.ready) return <div className="nx-card md-empty" aria-busy="true"><p>Opening the library</p></div>;
  if (!done.length && !problems.length) {
    return (
      <div className="nx-card md-empty" data-testid="media-library-empty">
        <LibraryBig className="w-9 h-9" strokeWidth={1.5} />
        <h3>Your library is empty</h3>
        <p>What you save appears here with its cover, ready to play.</p>
        <GlassButton variant="primary" onClick={onStart}>
          Paste a link
        </GlassButton>
      </div>
    );
  }

  return (
    <div ref={root} className="md-library" data-testid="media-library">
      <div className="md-library-bar">
        <SegmentedGlassBar<Filter>
          layoutId="media-library-filter"
          size="sm"
          ariaLabel="Show"
          value={filter}
          onChange={setFilter}
          options={[
            { id: 'all', label: 'All' },
            { id: 'video', label: 'Video', icon: <Film className="w-3.5 h-3.5" />, disabled: !kinds.has('video') },
            { id: 'audio', label: 'Audio', icon: <Music className="w-3.5 h-3.5" />, disabled: !kinds.has('audio') },
            { id: 'image', label: 'Pictures', icon: <ImageIcon className="w-3.5 h-3.5" />, disabled: !kinds.has('image') },
          ]}
        />
        <label className="nx-field md-find">
          <Search className="w-4 h-4" />
          <input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Title, channel or site" aria-label="Search the library" data-testid="media-library-search" />
        </label>
        <select className="md-select" value={sort} onChange={(e) => setSort(e.target.value as Sort)} aria-label="Order">
          <option value="new">Newest first</option>
          <option value="size">Largest first</option>
          <option value="name">By name</option>
        </select>
        <span className="md-library-sum">
          {done.length === 1 ? '1 file' : `${done.length} files`}
          {total > 0 ? `, ${formatBytes(total)}` : ''}
        </span>
        <GlassButton size="sm" variant="ghost" onClick={() => setClearing(true)} testId="media-library-clear">
          Clear list
        </GlassButton>
      </div>

      {problems.length > 0 && filter === 'all' && !q && (
        <section className="nx-card md-queue" aria-label="Not finished">
          <div className="md-queue-head">
            <h3>
              Not finished<span className="home-count">{problems.length}</span>
            </h3>
          </div>
          <ul className="md-jobs">
            {problems.slice(0, 12).map((e) => (
              <JobRow key={e.id} e={e} onOpen={onOpen} onDelete={onDelete} onFix={onFix} notify={notify} />
            ))}
          </ul>
        </section>
      )}

      {groups.map((g, i) =>
        g.items.length ? (
          <motion.section
            key={g.title || 'all'}
            initial={still ? false : { opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: still ? 0 : 0.3, delay: still ? 0 : Math.min(i, 4) * 0.05, ease: [0.22, 1, 0.36, 1] }}
          >
            {g.title && <h3 className="md-library-day">{g.title}</h3>}
            <ul className="md-shelf">
              {g.items.map((e) => (
                <Tile key={e.id} e={e} marked={e.id === mark} onOpen={onOpen} onDelete={onDelete} notify={notify} />
              ))}
            </ul>
          </motion.section>
        ) : null
      )}
      {done.length > 0 && !shown.length && <p className="md-list-note">Nothing matches “{find || filter}”.</p>}

      <GlassModal open={clearing} title="Clear the list?" onClose={() => setClearing(false)} maxWidth="max-w-md">
        <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
          The library forgets these {store.history.filter((e) => !isActive(e)).length} entries. The files stay where they are.
        </p>
        <div className="flex justify-end gap-2">
          <GlassButton variant="secondary" onClick={() => setClearing(false)}>
            Keep it
          </GlassButton>
          <GlassButton
            variant="danger"
            onClick={() => {
              setClearing(false);
              clearMedia()
                .then((n) => notify(n === 1 ? '1 entry removed. The file is untouched.' : `${n} entries removed. The files are untouched.`, 'success'))
                .catch((x: unknown) => notify(explain(x instanceof Error ? x.message : '').text, 'error'));
            }}
          >
            Clear the list
          </GlassButton>
        </div>
      </GlassModal>
    </div>
  );
};
