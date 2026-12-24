import React, { useMemo } from 'react';
import type { FullSystemSnapshot } from '../../types/nexus';
import { formatBytes } from '../../api/client';
import { programName } from '../../utils/hardware';

interface Piece {
  id: string;
  label: string;
  bytes: number;
  kind: 'program' | 'rest' | 'free';
}
interface Tile extends Piece {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Squarified treemap: tiles as close to squares as their sizes allow. */
export function lay(pieces: Piece[], W: number, H: number): Tile[] {
  const total = pieces.reduce((n, p) => n + p.bytes, 0);
  if (!(total > 0)) return [];
  const todo = pieces.filter((p) => p.bytes > 0).map((p) => ({ p, a: (p.bytes / total) * W * H }));
  const out: Tile[] = [];
  let [x, y, w, h] = [0, 0, W, H];
  const worst = (row: { a: number }[], side: number) => {
    const sum = row.reduce((n, r) => n + r.a, 0);
    const thick = sum / side;
    return Math.max(...row.map((r) => Math.max(thick / (r.a / thick), r.a / thick / thick)));
  };
  while (todo.length) {
    const side = Math.min(w, h);
    const row = [todo.shift()!];
    while (todo.length && worst([...row, todo[0]], side) <= worst(row, side)) row.push(todo.shift()!);
    const sum = row.reduce((n, r) => n + r.a, 0);
    const thick = sum / side;
    let at = 0;
    for (const r of row) {
      const len = r.a / thick;
      out.push(w >= h ? { ...r.p, x, y: y + at, w: thick, h: len } : { ...r.p, x: x + at, y, w: len, h: thick });
      at += len;
    }
    if (w >= h) {
      x += thick;
      w -= thick;
    } else {
      y += thick;
      h -= thick;
    }
  }
  return out;
}

/** The whole memory as one surface: every program as large as what it holds. */
export const MemoryMap: React.FC<{ s: FullSystemSnapshot; onProgram: (name: string) => void }> = ({ s, onProgram }) => {
  const m = s.memory;
  const tiles = useMemo(() => {
    const top = [...s.top_processes].sort((a, b) => b.memory_bytes - a.memory_bytes).slice(0, 14);
    const named = top.reduce((n, p) => n + p.memory_bytes, 0);
    const used = Math.max(m.used_bytes, named);
    // Programs on the left, then what has no large owner, then what is free.
    const share = (bytes: number) => (bytes / Math.max(1, m.total_bytes, used)) * 100;
    const tail: Piece[] = [
      { id: ' rest', label: 'Everything else', bytes: used - named, kind: 'rest' },
      { id: ' free', label: 'Free', bytes: Math.max(0, m.total_bytes - used), kind: 'free' },
    ];
    let x = share(named);
    const programs = top.map((p): Piece => ({ id: p.name, label: programName(p.name), bytes: p.memory_bytes, kind: 'program' }));
    return [
      ...lay(programs, x, 46),
      ...tail.map((t): Tile => {
        const w = share(t.bytes);
        x += w;
        return { ...t, x: x - w, y: 0, w, h: 46 };
      }),
    ];
  }, [s.top_processes, m.used_bytes, m.total_bytes]);
  return (
    <div className="pc-programs" data-testid="analyzer-programs">
      <h4>What is in it now</h4>
      <ul className="pc-map" data-testid="analyzer-memory-map">
        {tiles.map((t) => (
          <li
            key={t.id}
            data-kind={t.kind}
            data-small={t.w < 11 || t.h < 10}
            data-tiny={t.w < 7.5 || t.h < 5.5}
            title={`${t.label}: ${formatBytes(t.bytes)}`}
            style={{ left: `${t.x}%`, top: `${(t.y / 46) * 100}%`, width: `${t.w}%`, height: `${(t.h / 46) * 100}%` }}
          >
            {t.kind === 'program' ? <button type="button" aria-label={`${t.label}, ${formatBytes(t.bytes)}: close or end it`} onClick={() => onProgram(t.id)}><strong>{t.label}</strong><span>{formatBytes(t.bytes)}</span></button> : <div><strong>{t.label}</strong><span>{formatBytes(t.bytes)}</span></div>}
          </li>
        ))}
      </ul>
    </div>
  );
};
