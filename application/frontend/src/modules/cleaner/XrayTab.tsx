import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, FileWarning, Folder, FolderOpen, Search, Trash2 } from 'lucide-react';
import type { CleanerScanProgress, CleanerScanReport, StorageLargeFileEntry } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { GlassButton } from '../../components/GlassUI';
import { useElementSize } from '../../components/motionKit';
import { isMotionDisabled } from '../../utils/motion';
import { folderOf, lastPart } from './kinds';
import { LANG } from '../../utils/lang';

interface Place {
  name: string;
  path: string;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Fills a rectangle with pieces as square as they can be, the largest first. */
export function pieces(values: number[], W: number, H: number): Box[] {
  const total = values.reduce((a, b) => a + b, 0);
  if (!total || W <= 0 || H <= 0) return [];
  const areas = values.map((v) => (v / total) * W * H);
  const out: Box[] = [];
  let [x, y, w, h, i] = [0, 0, W, H, 0];
  while (i < areas.length) {
    const side = Math.min(w, h);
    const bad = (row: number[], sum: number) => Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
    const row = [areas[i]];
    let sum = areas[i];
    let j = i + 1;
    while (j < areas.length && bad([...row, areas[j]], sum + areas[j]) <= bad(row, sum)) {
      row.push(areas[j]);
      sum += areas[j];
      j += 1;
    }
    const thick = sum / side;
    let at = 0;
    for (const a of row) {
      const len = a / thick;
      out.push(w >= h ? { x, y: y + at, w: thick, h: len } : { x: x + at, y, w: len, h: thick });
      at += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
    i = j;
  }
  return out;
}

interface Cell {
  id: string;
  name: string;
  path: string | null;
  bytes: number;
  files: number | null;
}

/** Where the space goes: every folder a piece as large as what is in it. */
const Map_: React.FC<{ report: CleanerScanReport; onOpen: (p: Place) => void }> = ({ report, onOpen }) => {
  const [box, size] = useElementSize<HTMLDivElement>();
  const root = report.scanned_roots[0] ?? '';
  const cells = useMemo<Cell[]>(() => {
    const cut = (p: string) => p.replace(/[\\/]+$/, '');
    const here = report.largest_folders.filter((f) => cut(f.path) === cut(root) || cut(f.path.slice(0, f.path.length - f.name.length)) === cut(root));
    const top = here.slice(0, 22).map((f) => ({ id: f.path, name: cut(f.path) === cut(root) ? 'Files right here' : f.name, path: cut(f.path) === cut(root) ? null : f.path, bytes: f.logical_bytes, files: f.file_count }));
    const rest = report.total_logical_bytes_walked - top.reduce((s, c) => s + c.bytes, 0);
    if (rest > report.total_logical_bytes_walked * 0.002) top.push({ id: 'rest', name: 'Everything else', path: null, bytes: rest, files: null as unknown as number });
    return top.sort((a, b) => b.bytes - a.bytes);
  }, [report, root]);
  const [hot, setHot] = useState<string | null>(null);
  const boxes = useMemo(() => pieces(cells.map((c) => c.bytes), size.width, size.height), [cells, size.width, size.height]);
  const largest = cells[0]?.bytes ?? 1;
  const point = (id: string) => ({ 'data-hot': hot === id || undefined, onPointerEnter: () => setHot(id), onPointerLeave: () => setHot(null) });
  return (
    <section className="nx-card cl-space">
    <div className="cl-map" ref={box} role="list" aria-label="Folders by size">
      {cells.map((c, i) => {
        const b = boxes[i];
        if (!b) return null;
        const roomy = b.w > 74 && b.h > 42;
        const says = `${c.name}, ${formatBytes(c.bytes)}${c.files ? `, ${c.files.toLocaleString(LANG)} files` : ''}`;
        const style = { left: b.x, top: b.y, width: Math.max(0, b.w - 4), height: Math.max(0, b.h - 4), '--cl-share': `${14 + 34 * Math.sqrt(c.bytes / largest)}%` } as React.CSSProperties;
        const body = roomy && (
          <>
            <strong>{c.name}</strong>
            <small>{formatBytes(c.bytes)}</small>
          </>
        );
        return c.path ? (
          <button key={c.id} type="button" role="listitem" tabIndex={-1} data-roomy={roomy} style={style} title={`${says}. Look inside`} aria-label={`${says}. Look inside`} onClick={() => onOpen({ name: c.name, path: c.path! })} {...point(c.id)}>
            {body}
          </button>
        ) : (
          <div key={c.id} role="listitem" data-roomy={roomy} style={style} title={says} data-flat="true" {...point(c.id)}>
            {body}
          </div>
        );
      })}
    </div>
    {/* Small folders are too small for a name in the drawing. Here they have one. */}
    <ul className="cl-names">
      {cells.map((c) => (
        <li key={c.id}>
          <button type="button" disabled={!c.path} onClick={() => c.path && onOpen({ name: c.name, path: c.path })} {...point(c.id)}>
            <span>{c.name}</span>
            <em>{formatBytes(c.bytes)}</em>
            {c.path && <ChevronRight className="w-4 h-4" />}
          </button>
        </li>
      ))}
    </ul>
    </section>
  );
};

export const XrayTab: React.FC<{
  report: CleanerScanReport | null;
  trail: Place[];
  scan: CleanerScanProgress | null;
  wrong: string | null;
  onOpen: (trail: Place[]) => void;
  onStop: () => void;
  onMove: (f: StorageLargeFileEntry) => void;
}> = ({ report, trail, scan, wrong, onOpen, onStop, onMove }) => {
  const [places, setPlaces] = useState<Place[]>([]);
  const [typed, setTyped] = useState('');
  const still = isMotionDisabled();
  useEffect(() => {
    void nexusRpc<Place[]>('cleaner_places').then(setPlaces).catch(() => undefined);
  }, []);
  const inside = useCallback((p: Place) => onOpen([...trail, p]), [onOpen, trail]);
  const here = trail[trail.length - 1] ?? null;
  const widest = report?.type_breakdown[0]?.logical_bytes ?? 1;

  return (
    <>
      <div className="cl-places">
        {places.map((p) => (
          <button key={p.path} type="button" aria-pressed={trail[0]?.path === p.path} onClick={() => onOpen([p])}>
            <Folder className="w-4 h-4" />
            <span title={p.name}>{p.name}</span>
          </button>
        ))}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const path = typed.trim().replace(/^"|"$/g, '');
            if (path) onOpen([{ name: lastPart(path), path }]);
          }}
        >
          <label className="nx-field">
            <Search className="w-4 h-4" />
            <input type="text" value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Another folder, for example D:\Games" aria-label="Another folder" data-testid="cleaner-custom-root-input" spellCheck={false} />
          </label>
        </form>
      </div>

      {here && (
        <nav className="cl-trail" aria-label="Where you are">
          {trail.map((p, i) => (
            <React.Fragment key={p.path}>
              {i > 0 && <ChevronRight className="w-4 h-4" />}
              <button type="button" aria-current={i === trail.length - 1 ? 'location' : undefined} onClick={() => i < trail.length - 1 && onOpen(trail.slice(0, i + 1))}>
                {p.name}
              </button>
            </React.Fragment>
          ))}
          {report && !scan && (
            <span>
              {formatBytes(report.total_logical_bytes_walked)} in {report.files_scanned.toLocaleString(LANG)} files
            </span>
          )}
        </nav>
      )}

      {scan ? (
        <div className="nx-card cl-wait" data-testid="cleaner-live-progress">
          <i />
          <h3>{formatBytes(scan.bytes_walked ?? 0)}</h3>
          <p>
            {(scan.files_scanned ?? 0).toLocaleString(LANG)} files looked at
            <small>{scan.current_path || 'Starting'}</small>
          </p>
          <GlassButton onClick={onStop} testId="cleaner-cancel-scan-btn">
            Stop
          </GlassButton>
        </div>
      ) : wrong ? (
        <div className="nx-card md-empty">
          <FileWarning className="w-9 h-9" strokeWidth={1.5} />
          <h3>That did not work</h3>
          <p>{wrong}</p>
        </div>
      ) : !report || !here ? (
        <div className="nx-card md-empty">
          <FolderOpen className="w-9 h-9" strokeWidth={1.5} />
          <h3>Choose a folder to look inside</h3>
          <p>NEXUS draws every folder as large as what is in it. Nothing is changed.</p>
        </div>
      ) : report.files_scanned === 0 ? (
        <div className="nx-card md-empty">
          <Folder className="w-9 h-9" strokeWidth={1.5} />
          <h3>This folder is empty</h3>
        </div>
      ) : (
        <AnimatePresence mode="wait" initial={false}>
          <motion.div key={here.path} className="cl-xray" initial={still ? false : { opacity: 0, scale: 0.985 }} animate={{ opacity: 1, scale: 1 }} exit={still ? undefined : { opacity: 0, scale: 1.02 }} transition={{ duration: still ? 0 : 0.18 }}>
            <Map_ report={report} onOpen={inside} />
            <div className="cl-below">
              <section className="nx-card">
                <h3>By kind</h3>
                <ul className="cl-types">
                  {report.type_breakdown.slice(0, 8).map((t) => (
                    <li key={t.group}>
                      <span>{t.group}</span>
                      <i>
                        <b style={{ width: `${Math.max(1, (t.logical_bytes / widest) * 100)}%` }} />
                      </i>
                      <em>{formatBytes(t.logical_bytes)}</em>
                    </li>
                  ))}
                </ul>
              </section>
              <section className="nx-card">
                <h3>Largest files</h3>
                <ul className="cl-files">
                  {report.largest_files.slice(0, 12).map((f) => (
                    <li key={f.path}>
                      <span>
                        <strong title={f.path}>{f.name}</strong>
                        <small>{folderOf(f.path)}</small>
                      </span>
                      <em>{formatBytes(f.logical_bytes)}</em>
                      <ActionMenu
                        label={`More for ${f.name}`}
                        actions={[
                          { id: 'show', label: 'Show in folder', icon: FolderOpen, run: () => void nexusRpc('cleaner_show', { path: f.path }).catch(() => undefined) },
                          ...(f.risk_tier === 'RED' ? [] : [{ id: 'bin', label: 'Move to the Recycle Bin', icon: Trash2, danger: true, run: () => onMove(f) }]),
                        ]}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          </motion.div>
        </AnimatePresence>
      )}
    </>
  );
};
