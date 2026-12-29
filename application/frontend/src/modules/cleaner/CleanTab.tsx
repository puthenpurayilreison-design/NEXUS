import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, CircleAlert, CircleCheck, FolderOpen, Lock, RotateCcw, Search, Trash2 } from 'lucide-react';
import type { CleanerCandidateItem, CleanerExecuteProgress, CleanerScanProgress, CleanerScanReport } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { AnimatedNumber } from '../../components/motionKit';
import { isMotionDisabled } from '../../utils/motion';
import { Ring, type Slice } from './Ring';
import { folderOf, pilesOf, sumOf, type Pile } from './kinds';
import type { Moved } from './useCleaner';
import { LANG } from '../../utils/lang';

const SHOWN = 120;
const files = (n: number) => (n === 1 ? '1 file' : `${n.toLocaleString(LANG)} files`);

/** One kind of file: a tick for all, and the single files behind the arrow. */
const PileRow: React.FC<{
  pile: Pile;
  chosen: Set<string>;
  onAll: (pile: Pile, on: boolean) => void;
  onOne: (path: string) => void;
}> = ({ pile, chosen, onAll, onOne }) => {
  const [open, setOpen] = useState(false);
  const still = isMotionDisabled();
  const on = pile.items.reduce((n, i) => n + (chosen.has(i.path) ? 1 : 0), 0);
  const all = on === pile.items.length;
  const listed = useMemo(() => [...pile.items].sort((a, b) => b.logical_bytes - a.logical_bytes).slice(0, SHOWN), [pile.items]);
  return (
    <li className="cl-pile" data-testid={`cleaner-pile-${pile.id}`}>
      <div>
        <input
          type="checkbox"
          checked={all}
          ref={(el) => {
            if (el) el.indeterminate = on > 0 && !all;
          }}
          onChange={() => onAll(pile, !all)}
          aria-label={`All of ${pile.info.label}`}
        />
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
          <span className="cl-icon">
            <pile.info.icon className="w-[18px] h-[18px]" />
          </span>
          <span className="cl-words">
            <strong>{pile.info.label}</strong>
            <small>{pile.info.what}</small>
          </span>
          <span className="cl-size">
            <strong>{formatBytes(pile.bytes)}</strong>
            <small>{on > 0 && !all ? `${on.toLocaleString(LANG)} of ${files(pile.items.length)}` : files(pile.items.length)}</small>
          </span>
          <ChevronDown className="w-4 h-4 cl-chevron" />
        </button>
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            className="cl-inside"
            initial={still ? false : { height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={still ? undefined : { height: 0, opacity: 0 }}
            transition={{ duration: still ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
            <p>{pile.info.after}</p>
            <ul>
              {listed.map((i) => (
                <FileLine key={i.path} item={i} on={chosen.has(i.path)} onOne={onOne} />
              ))}
            </ul>
            {pile.items.length > SHOWN && <p className="cl-rest">and {files(pile.items.length - SHOWN)} more, all smaller</p>}
          </motion.div>
        )}
      </AnimatePresence>
    </li>
  );
};

const FileLine = React.memo<{ item: CleanerCandidateItem; on: boolean; onOne: (path: string) => void }>(({ item, on, onOne }) => (
  <li>
    <label>
      <input type="checkbox" checked={on} onChange={() => onOne(item.path)} data-testid="cleaner-item-checkbox" />
      <span>
        <strong>{item.name}</strong>
        <small title={item.path}>{folderOf(item.path)}</small>
      </span>
      <em>{formatBytes(item.logical_bytes)}</em>
    </label>
    <button type="button" className="nx-icon-btn" aria-label={`Show ${item.name} in its folder`} title="Show in folder" onClick={() => void nexusRpc('cleaner_show', { path: item.path }).catch(() => undefined)}>
      <FolderOpen className="w-4 h-4" />
    </button>
  </li>
));

/** Before anything was looked at: a magnifier that wanders over dust, and makes larger what it passes. */
const DUST = Array.from({ length: 34 }, (_, i) => { const a = i * 2.39996, r = 13 + 60 * Math.sqrt((i + 0.5) / 34); return [100 + Math.cos(a) * r, 100 + Math.sin(a) * r, 1.2 + ((i * 7) % 5) * 0.55, i % 4] as const; });
const Dust: React.FC = () => <>{DUST.map(([x, y, r, k], i) => <circle key={i} cx={x} cy={y} r={r} data-k={k} />)}</>;
const Glass: React.FC = () => (
  <svg className="cl-glass" viewBox="0 0 200 200" aria-hidden="true">
    <defs><clipPath id="cl-eye"><circle cx="100" cy="100" r="27" className="cl-wander" /></clipPath></defs>
    <g className="cl-dust"><Dust /></g>
    <g clipPath="url(#cl-eye)"><rect width="200" height="200" className="cl-eye-back" /><g className="cl-dust cl-near"><Dust /></g></g>
    <g className="cl-wander cl-tool"><path d="M120 120l21 21" /><circle cx="100" cy="100" r="27" /><path d="M84 90a19 19 0 0 1 14-9" className="cl-shine" /></g>
  </svg>
);

export const CleanTab: React.FC<{
  report: CleanerScanReport | null;
  scan: CleanerScanProgress | null;
  move: CleanerExecuteProgress | null;
  moved: Moved | null;
  chosen: Set<string>;
  setChosen: (s: Set<string>) => void;
  /** Safe files go to the bin too, instead of for good. */
  viaBin: boolean;
  onViaBin: (on: boolean) => void;
  onMove: () => void;
  onStop: () => void;
  /** The bin is being emptied, or everything brought back. */
  busy: 'empty' | 'undo' | null;
  onUndo: () => void;
  onEmpty: () => void;
  onTwins: () => void;
  onLook: () => void;
}> = ({ report, scan, move, moved, chosen, setChosen, viaBin, onViaBin, onMove, onStop, busy, onUndo, onEmpty, onTwins, onLook }) => {
  const [guarded, setGuarded] = useState(false);
  const piles = useMemo(() => (report ? pilesOf(report) : []), [report]);
  const picked = useMemo(() => piles.map((p) => p.items.filter((i) => chosen.has(i.path))), [piles, chosen]);
  const bytes = useMemo(() => sumOf(picked.flat()), [picked]);
  const count = picked.reduce((n, l) => n + l.length, 0);
  const twins = report?.duplicate_reclaimable_bytes ?? 0;
  const slices: Slice[] = useMemo(() => {
    const part = (safe: boolean) => ({ value: sumOf(piles.filter((p) => p.safe === safe).flatMap((p) => p.items)), chosen: sumOf(picked.filter((_, i) => piles[i].safe === safe).flat()) });
    return [
      { id: 'safe', color: 'var(--tone-emerald)', ...part(true) },
      { id: 'look', color: 'var(--tone-amber)', ...part(false) },
      { id: 'twins', color: 'var(--tone-indigo)', value: twins, chosen: 0 },
    ];
  }, [piles, picked, twins]);
  const drive = useMemo(() => {
    if (!report?.drives.length) return null;
    const root = (report.scanned_roots[0] ?? '').toLowerCase();
    return [...report.drives].filter((d) => root.startsWith(d.mount_point.toLowerCase())).sort((a, b) => b.mount_point.length - a.mount_point.length)[0] ?? [...report.drives].sort((a, b) => b.total_bytes - a.total_bytes)[0];
  }, [report]);
  const left = useMemo(() => {
    const by = new Map<string, number>();
    for (const c of report?.candidates ?? []) if (c.risk_tier === 'RED') by.set(c.subcategory, (by.get(c.subcategory) ?? 0) + 1);
    return [...by.entries()].sort((a, b) => b[1] - a[1]);
  }, [report]);

  const all = (pile: Pile, on: boolean) => {
    const next = new Set(chosen);
    for (const i of pile.items) if (on) next.add(i.path);
      else next.delete(i.path);
    setChosen(next);
  };
  const one = (path: string) => {
    const next = new Set(chosen);
    if (!next.delete(path)) next.add(path);
    setChosen(next);
  };

  const looking = scan !== null, ready = !looking && !report && !move;
  const found = slices.reduce((s, x) => s + x.value, 0);
  const share = (v: number) => (drive ? `${(v / drive.total_bytes) * 100}%` : '0%');
  return (
    <>
      <section className="nx-card cl-hero" data-ready={ready || undefined} data-testid={looking ? 'cleaner-live-progress' : ready ? 'cleaner-ready' : 'cleaner-summary'}>
        <Ring slices={slices} looking={looking} progress={move ? move.percent : null}>
          {ready ? (
            <Glass />
          ) : looking ? (
            <>
              <strong>{formatBytes(scan?.bytes_walked ?? 0)}</strong>
              <small>looked through</small>
            </>
          ) : move ? (
            <>
              <strong>{Math.round(move.percent)} %</strong>
              <small>{move.phase === 'deleting' ? 'deleted' : 'done'}</small>
            </>
          ) : (
            <>
              <strong>
                <AnimatedNumber value={bytes} format={(v) => formatBytes(v)} />
              </strong>
              <small>{count ? 'chosen' : found ? 'nothing chosen' : 'to clean up'}</small>
            </>
          )}
        </Ring>
        <div className="cl-say">
          {ready ? (
            <>
              <h3>What can go from this computer?</h3>
              <p>NEXUS looks through temporary files, caches and your downloads. It only looks: you choose what goes.</p>
              <GlassButton variant="primary" size="lg" onClick={onLook} testId="cleaner-start-btn">
                <Search className="w-[18px] h-[18px]" /> Start searching
              </GlassButton>
            </>
          ) : looking ? (
            <>
              <h3>Looking for what can go</h3>
              <p className="cl-path">{scan?.current_path || 'Starting'}</p>
              <dl>
                <div>
                  <dt>Files</dt>
                  <dd>{(scan?.files_scanned ?? 0).toLocaleString(LANG)}</dd>
                </div>
                <div>
                  <dt>Folders</dt>
                  <dd>{(scan?.dirs_scanned ?? 0).toLocaleString(LANG)}</dd>
                </div>
                <div>
                  <dt>Compared</dt>
                  <dd>{(scan?.files_hashed ?? 0).toLocaleString(LANG)}</dd>
                </div>
              </dl>
              <GlassButton onClick={onStop} testId="cleaner-cancel-scan-btn">
                Stop
              </GlassButton>
            </>
          ) : move ? (
            <>
              <h3>{move.phase === 'moving_to_trash' ? 'Moving to the Recycle Bin' : 'Cleaning up'}</h3>
              <p className="cl-path">{move.current_item || 'Checking every file once more'}</p>
              <dl>
                <div>
                  <dt>Files</dt>
                  <dd>
                    {(move.processed_items ?? 0).toLocaleString(LANG)} of {(move.total_items ?? 0).toLocaleString(LANG)}
                  </dd>
                </div>
              </dl>
              <GlassButton onClick={onStop}>Stop</GlassButton>
            </>
          ) : moved && moved.count > 0 ? (
            <>
              <h3>
                <CircleCheck className="w-6 h-6" /> {moved.deleted ? `${formatBytes(moved.deletedBytes)} free again` : `${formatBytes(moved.bytes)} in the Recycle Bin`}
              </h3>
              <p data-testid="cleaner-result">
                {moved.deleted
                  ? `${files(moved.deleted)} ${moved.deleted === 1 ? 'is' : 'are'} deleted for good.${moved.count > moved.deleted ? ` ${files(moved.count - moved.deleted)} of yours ${moved.count - moved.deleted === 1 ? 'lies' : 'lie'} in the Recycle Bin.` : ''}`
                  : `${files(moved.count)} left ${moved.count === 1 ? 'its' : 'their'} place. The space is free once you empty the bin.`}
                {moved.stayed.length > 0 && ` ${files(moved.stayed.length)} stayed: ${moved.stayed[0].why.toLowerCase() || 'in use.'}`}
                {moved.cameBack > 0 && ` ${files(moved.cameBack)} ${moved.cameBack === 1 ? 'was' : 'were'} written again at once.`}
              </p>
              {moved.open.length > 0 && (
                <p className="cl-open" data-testid="cleaner-open-programs">
                  <CircleAlert className="w-4 h-4" /> {moved.open.join(' and ')} {moved.open.length === 1 ? 'is' : 'are'} open. Close {moved.open.length === 1 ? 'it' : 'them'} and clean again to remove the rest.
                </p>
              )}
              <div className="cl-do">
                {moved.count > moved.deleted && (
                  <>
                    <GlassButton variant="primary" loading={busy === 'empty'} disabled={busy !== null} onClick={onEmpty} testId="cleaner-empty-bin-btn">
                      <Trash2 className="w-4 h-4" /> Empty the Recycle Bin
                    </GlassButton>
                    <GlassButton loading={busy === 'undo'} disabled={busy !== null} onClick={onUndo} testId="cleaner-undo-btn">
                      <RotateCcw className="w-4 h-4" /> {moved.deleted ? 'Bring mine back' : 'Undo'}
                    </GlassButton>
                  </>
                )}
                {(moved.deleted > 0 || moved.open.length > 0) && <GlassButton onClick={onLook} testId="cleaner-again-btn">Look again</GlassButton>}
              </div>
            </>
          ) : (
            <>
              <h3>{found > 0 ? `${formatBytes(found)} could go` : 'Nothing to clean up'}</h3>
              <p>{found > 0 ? `What is safe is already chosen. ${viaBin ? 'Everything goes to the Recycle Bin first.' : 'It is deleted at once, and your own files go to the Recycle Bin.'}` : 'There is nothing left behind in the usual places.'}</p>
              {drive && (
                <div className="cl-drive">
                  <div className="cl-bar" role="img" aria-label={`${formatBytes(drive.available_bytes)} free of ${formatBytes(drive.total_bytes)}`}>
                    <i style={{ width: share(Math.max(0, drive.used_bytes - bytes)) }} />
                    <i data-kind="go" style={{ width: share(Math.min(bytes, drive.used_bytes)) }} />
                  </div>
                  <span>
                    {drive.mount_point.replace(/\\$/, '')} {formatBytes(drive.available_bytes)} free of {formatBytes(drive.total_bytes)}
                  </span>
                </div>
              )}
              <div className="cl-do">
                {found > 0 ? (
                  <GlassButton variant="primary" disabled={!count} onClick={onMove} testId="cleaner-review-trash-btn">
                    <Trash2 className="w-4 h-4" /> {count ? (viaBin ? `Move ${files(count)} to the Recycle Bin` : `Delete ${files(count)}`) : 'Choose something below'}
                  </GlassButton>
                ) : (
                  <GlassButton onClick={onLook}>Look again</GlassButton>
                )}
              </div>
              {found > 0 && (
                <label className="cl-way">
                  <input type="checkbox" checked={viaBin} onChange={(e) => onViaBin(e.target.checked)} data-testid="cleaner-via-bin" /> Move everything to the Recycle Bin first
                </label>
              )}
            </>
          )}
        </div>
      </section>

      {moved && moved.stayed.length > 1 && !looking && !move && (
        <details className="nx-card cl-stayed">
          <summary>{files(moved.stayed.length)} stayed where they are</summary>
          <ul>
            {moved.stayed.slice(0, 60).map((s, i) => (
              <li key={i}>
                <strong>{s.name}</strong> <small>{s.why}</small>
              </li>
            ))}
          </ul>
        </details>
      )}

      {!looking && report && (
        <>
          {[true, false].map((safe) => {
            const list = piles.filter((p) => p.safe === safe);
            return list.length === 0 ? null : (
              <section key={String(safe)} className="cl-group">
                <h3>
                  <i style={{ background: safe ? 'var(--tone-emerald)' : 'var(--tone-amber)' }} />
                  {safe ? 'Safe to remove' : 'Look first'}
                  <small>{safe ? 'Programs make these again by themselves' : 'Only you know whether you still need them'}</small>
                </h3>
                <ul className="nx-card" aria-busy={move !== null}>
                  {list.map((p) => (
                    <PileRow key={p.id} pile={p} chosen={chosen} onAll={all} onOne={one} />
                  ))}
                </ul>
              </section>
            );
          })}
          {twins > 0 && (
            <button type="button" className="nx-card cl-link" onClick={onTwins}>
              <i style={{ background: 'var(--tone-indigo)' }} />
              <span>
                <strong>{formatBytes(twins)} lie on the disk twice</strong>
                <small>The same files in more than one place</small>
              </span>
              <ChevronDown className="w-4 h-4 -rotate-90" />
            </button>
          )}
          {left.length > 0 && (
            <section className="cl-guard">
              <button type="button" aria-expanded={guarded} onClick={() => setGuarded(!guarded)}>
                <Lock className="w-4 h-4" /> NEXUS left {left.length === 1 && left[0][1] === 1 ? 'one thing' : `${left.reduce((n, l) => n + l[1], 0).toLocaleString(LANG)} things`} alone
                <ChevronDown className="w-4 h-4 cl-chevron" />
              </button>
              {guarded && (
                <ul>
                  {left.map(([name, n]) => (
                    <li key={name}>
                      {name} <em>{n.toLocaleString(LANG)}</em>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          {report.truncated_at_cap && (
            <p className="md-notice">
              <CircleAlert className="w-4 h-4" />
              <span>There are more files than NEXUS lists at once. Clean these up, then look again.</span>
            </p>
          )}
        </>
      )}
    </>
  );
};
