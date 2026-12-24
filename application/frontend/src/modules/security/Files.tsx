/** The files on the table, beside whatever you are doing with them. One choice here counts for all four parts. */
import React, { useEffect, useRef, useState } from 'react';
import { Check, FileArchive, FileCode2, FileText, FileType2, Film, FolderOpen, Image as ImageIcon, Layers, Music, Plus, Square, Trash2, TriangleAlert, X, File as Plain } from 'lucide-react';
import { ActionMenu } from '../../components/ActionMenu';
import { ProgressRing } from '../../components/motionKit';
import { formatBytes } from '../../api/client';
import { filesOf, type Incoming } from '../files/bench';
import { isBusy, picture, table, type Coming, type Family, type Job, type Row, type Table } from './table';
import { ANSWERS, FAMILIES, many, SORTS, stageOf } from './words';

export type Part = 'data' | 'clean' | 'take' | 'check';
export const ALL = 'all';
const ICONS: Record<Family, React.FC<{ size?: number }>> = { image: ImageIcon, video: Film, audio: Music, pdf: FileText, office: FileType2, text: FileText, code: FileCode2, archive: FileArchive, other: Plain };

/** The small picture of a file, asked for only when its row is on the screen. */
export const Thumb: React.FC<{ row: Row; size?: number }> = ({ row, size = 40 }) => {
  const el = useRef<HTMLSpanElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const family = row.found?.kind.family, shows = family === 'image' || family === 'video' || family === 'audio';
  useEffect(() => {
    if (!shows || !el.current) return undefined;
    let on = true;
    const o = new IntersectionObserver((e) => {
      if (!e.some((x) => x.isIntersecting)) return;
      o.disconnect();
      void picture(row.id, 96).then((u) => on && setUrl(u));
    }, { rootMargin: '200px' });
    o.observe(el.current);
    return () => {
      on = false;
      o.disconnect();
    };
  }, [row.id, shows]);
  const Icon = ICONS[family ?? 'other'];
  return (
    <span className="sf-thumb" ref={el} data-family={family ?? 'other'} style={{ width: size, height: size }} aria-hidden="true">
      {url ? <img src={url} alt="" draggable={false} /> : <Icon size={Math.round(size * 0.46)} />}
    </span>
  );
};

/** How far a job is. A number only where bytes are counted; otherwise a word and a ring that turns. */
export const Progress: React.FC<{ job: Job; size?: number }> = ({ job, size = 22 }) => (
  <ProgressRing value={job.of > 0 && job.state === 'working' ? (job.done / job.of) * 100 : null} size={size} stroke={2.6} label={stageOf(job)} />
);

const jobOf = (r: Row, part: Part): Job | null => (part === 'clean' ? r.clean : part === 'take' ? r.take : part === 'check' ? r.check : null);

const End: React.FC<{ r: Row; part: Part }> = ({ r, part }) => {
  const j = isBusy(r.look) ? r.look : jobOf(r, part);
  if (j && isBusy(j)) return <Progress job={j} />;
  if (r.look?.state === 'failed') return <TriangleAlert size={15} className="sf-bad" aria-label="Not read" />;
  if (part === 'clean') {
    if (r.clean?.state === 'failed') return <TriangleAlert size={15} className="sf-bad" aria-label="Not cleaned" />;
    if (r.proof) return <span className="sf-ok" title="A clean copy is ready"><Check size={13} aria-label="A clean copy is ready" /></span>;
  }
  if (part === 'check' && r.result) return <span className="sf-answer" data-answer={r.result}>{ANSWERS[r.result].short}</span>;
  if (part === 'take' && r.taken) return <span className="sf-ok" title="What is inside was taken out"><Check size={13} aria-label="What is inside was taken out" /></span>;
  const shown = (['location', 'author', 'device'] as const).filter((s) => r.found?.exposed[s]);
  return (
    <span className="sf-gives">
      {shown.map((s) => { const Icon = SORTS[s].icon; return <Icon key={s} size={13} aria-label={`Says ${SORTS[s].one}`} />; })}
    </span>
  );
};

const line = (r: Row, part: Part): string => {
  if (r.look?.state === 'failed') return r.look.error ?? 'It could not be read';
  if (r.look?.state === 'stopped') return 'Stopped';
  if (!r.found) return r.look?.state === 'working' && r.look.of > 0 ? `Reading ${formatBytes(r.look.done)} of ${formatBytes(r.look.of)}` : stageOf(r.look);
  const j = jobOf(r, part);
  if (isBusy(j)) return j!.of > 0 ? `${stageOf(j)}, ${formatBytes(j!.done)} of ${formatBytes(j!.of)}` : stageOf(j);
  return `${r.found.kind.label === 'Unknown file' ? FAMILIES.other : r.found.kind.label} · ${formatBytes(r.size)}`;
};
export const shortName = (n: string): string => n.split(/[\\/]/).pop() || n;

const One: React.FC<{ r: Row; part: Part; on: boolean; choose: (id: string) => void }> = React.memo(({ r, part, on, choose }) => (
  <li className="sf-row" data-on={on || undefined} data-testid="sf-row" data-name={r.name}>
    <button type="button" aria-current={on || undefined} title={r.name} onClick={() => choose(r.id)}>
      <Thumb row={r} />
      <span className="sf-text"><b>{shortName(r.name)}</b><small>{line(r, part)}</small></span>
      <End r={r} part={part} />
    </button>
    <button type="button" className="nx-icon-btn sf-out" aria-label={`Take ${shortName(r.name)} off the table`} title="Take it off the table" onClick={() => void table.remove([r.id])}><X size={14} /></button>
  </li>
), (a, b) => a.on === b.on && a.part === b.part && a.choose === b.choose && (a.r === b.r || JSON.stringify(a.r) === JSON.stringify(b.r)));
One.displayName = 'One';

const Arriving: React.FC<{ c: Coming }> = ({ c }) => (
  <li className="sf-row" data-coming="true" data-bad={c.error ? true : undefined}>
    <div>
      <span className="sf-thumb" style={{ width: 40, height: 40 }} aria-hidden="true">{c.error ? <TriangleAlert size={17} /> : <Plain size={18} />}</span>
      <span className="sf-text"><b>{shortName(c.name)}</b><small>{c.error ?? (c.share ? `Bringing it in, ${formatBytes(c.size * c.share)} of ${formatBytes(c.size)}` : 'Waiting')}</small></span>
      {!c.error && <ProgressRing value={c.share ? c.share * 100 : null} size={22} stroke={2.6} label="Bringing it in" />}
    </div>
    <button type="button" className="nx-icon-btn sf-out" aria-label={`Leave ${shortName(c.name)} out`} title="Leave it out" onClick={() => table.drop(c.key)}><X size={14} /></button>
  </li>
);

export const Files: React.FC<{ t: Table; part: Part; chosen: string | null; onChoose: (id: string) => void; onAdd: (l: Incoming[]) => void }> = ({ t, part, chosen, onChoose, onAdd }) => {
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
  const take = (e: React.ChangeEvent<HTMLInputElement>) => {
    const { list } = filesOf(e.target.files);
    e.target.value = '';
    onAdd(list);
  };
  const n = t.rows.length + t.coming.length, ended = t.rows.filter((r) => !isBusy(r.look)).length;
  const reading = t.coming.some((c) => !c.error) || t.rows.some((r) => isBusy(r.look));
  return (
    <aside className="nx-card sf" aria-label="Files on the table" data-testid="sx-files">
      <header>
        <div>
          <h3>{many(n, 'file')}</h3>
          <small aria-live="polite">{reading ? `${ended} of ${n} read` : 'On the table'}</small>
        </div>
        <button type="button" className="nx-icon-btn" aria-label="Add files" title="Add files" data-testid="sf-add" onClick={() => files.current?.click()}><Plus size={17} /></button>
        <ActionMenu
          label="More for the table"
          testId="sf-more"
          actions={[
            { id: 'folder', label: 'Add a folder', icon: FolderOpen, run: () => folder.current?.click() },
            ...(t.busy || reading ? [{ id: 'stop', label: 'Stop everything', icon: Square, run: () => void table.stop() }] : []),
            { id: 'clear', label: 'Take everything off', icon: Trash2, apart: true, run: () => void table.clear() },
          ]}
        />
      </header>
      <ul>
        {t.rows.length > 1 && (
          <li className="sf-row sf-all" data-on={chosen === ALL || undefined}>
            <button type="button" aria-current={chosen === ALL || undefined} data-testid="sf-all" onClick={() => onChoose(ALL)}>
              <span className="sf-thumb" style={{ width: 40, height: 40 }} aria-hidden="true"><Layers size={18} /></span>
              <span className="sf-text"><b>All the files</b><small>{part === 'clean' ? 'Clean them together' : part === 'data' ? 'Beside each other, on one map' : part === 'take' ? 'Everything that is inside' : 'One answer each'}</small></span>
            </button>
          </li>
        )}
        {t.rows.map((r) => <One key={r.id} r={r} part={part} on={chosen === r.id} choose={onChoose} />)}
        {t.coming.map((c) => <Arriving key={c.key} c={c} />)}
      </ul>
      <input ref={files} type="file" multiple hidden data-testid="sf-input" onChange={take} />
      <input ref={folder} type="file" multiple hidden webkitdirectory="true" onChange={take} />
    </aside>
  );
};
