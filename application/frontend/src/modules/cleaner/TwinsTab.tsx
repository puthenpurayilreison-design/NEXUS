import React, { useMemo } from 'react';
import { Copy, FolderOpen, Trash2 } from 'lucide-react';
import type { CleanerScanReport, DuplicateFileGroup } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { folderOf } from './kinds';
import { LANG } from '../../utils/lang';

/** The same file in several places. One of them always stays. */
export const TwinsTab: React.FC<{
  report: CleanerScanReport | null;
  looking: boolean;
  chosen: Set<string>;
  setChosen: (s: Set<string>) => void;
  busy: boolean;
  onMove: () => void;
  onLook: () => void;
}> = ({ report, looking, chosen, setChosen, busy, onMove, onLook }) => {
  const groups = report?.duplicate_groups ?? [];
  const bytes = useMemo(() => groups.reduce((s, g) => s + g.each_bytes * g.files.filter((f) => chosen.has(f.path)).length, 0), [groups, chosen]);
  const count = groups.reduce((n, g) => n + g.files.filter((f) => chosen.has(f.path)).length, 0);
  const copies = groups.reduce((n, g) => n + g.files.length - 1, 0);
  const toggle = (path: string) => {
    const next = new Set(chosen);
    if (!next.delete(path)) next.add(path);
    setChosen(next);
  };
  const every = () => setChosen(new Set(count === copies ? [] : groups.flatMap((g) => g.files.filter((f) => !f.keep_primary).map((f) => f.path))));

  if (!looking && !report) {
    return (
      <div className="nx-card md-empty" data-testid="cleaner-twins-ready">
        <Copy className="w-9 h-9" strokeWidth={1.5} />
        <h3>Is something on the disk twice?</h3>
        <p>NEXUS compares your downloads and the temporary folders when you say so.</p>
        <GlassButton variant="primary" onClick={onLook} testId="cleaner-twins-start-btn">Start searching</GlassButton>
      </div>
    );
  }
  if (looking || !report) {
    return (
      <div className="nx-card cl-wait">
        <i />
        <h3>Comparing files</h3>
        <p>Byte by byte, so nothing is taken for a copy that is not one.</p>
      </div>
    );
  }
  if (!groups.length) {
    return (
      <div className="nx-card md-empty">
        <Copy className="w-9 h-9" strokeWidth={1.5} />
        <h3>Nothing lies on the disk twice</h3>
        <p>NEXUS compared the files in your downloads and the temporary folders.</p>
        <GlassButton onClick={onLook}>Look again</GlassButton>
      </div>
    );
  }
  return (
    <>
      <div className="nx-card cl-act" data-testid="cleaner-duplicates-view">
        <span>
          <strong>{count ? `${formatBytes(bytes)} chosen` : `${formatBytes(report.duplicate_reclaimable_bytes)} lie on the disk twice`}</strong>
          <small>The oldest of each stays</small>
        </span>
        <GlassButton onClick={every} testId="duplicates-select-all-btn">
          {count === copies ? 'Choose none' : 'Choose all copies'}
        </GlassButton>
        <GlassButton variant="primary" disabled={!count} loading={busy} onClick={onMove} testId="duplicates-review-trash-btn">
          <Trash2 className="w-4 h-4" /> Move to the Recycle Bin
        </GlassButton>
      </div>
      <ul className="cl-twins">
        {groups.map((g) => (
          <Group key={g.group_id} group={g} chosen={chosen} onToggle={toggle} />
        ))}
      </ul>
    </>
  );
};

const Group: React.FC<{ group: DuplicateFileGroup; chosen: Set<string>; onToggle: (path: string) => void }> = ({ group, chosen, onToggle }) => {
  const free = group.files.filter((f) => !chosen.has(f.path));
  return (
    <li className="nx-card" data-testid="cleaner-duplicate-group">
      <header>
        <strong>{group.files[0].name}</strong>
        <small>
          {group.files.length} times, {formatBytes(group.each_bytes)} each
        </small>
      </header>
      <ul className="cl-files">
        {group.files.map((f) => {
          const lone = free.length === 1 && free[0] === f;
          return (
            <li key={f.path}>
              <label>
                <input type="checkbox" checked={chosen.has(f.path)} disabled={lone} onChange={() => onToggle(f.path)} aria-label={`${f.name} in ${folderOf(f.path)}`} />
                <span>
                  <strong title={f.path}>{f.name}</strong>
                  <small>{folderOf(f.path)}</small>
                </span>
              </label>
              <em>{lone ? 'stays' : new Date(f.modified_iso).toLocaleDateString(LANG, { day: 'numeric', month: 'short', year: 'numeric' })}</em>
              <button type="button" className="nx-icon-btn" aria-label={`Show ${f.name} in its folder`} title="Show in folder" onClick={() => void nexusRpc('cleaner_show', { path: f.path }).catch(() => undefined)}>
                <FolderOpen className="w-4 h-4" />
              </button>
            </li>
          );
        })}
      </ul>
    </li>
  );
};
