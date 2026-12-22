import React, { useEffect, useRef, useState } from 'react';
import { SPRING } from '../../utils/motion';
import { AnimatePresence, motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';
import { ratioOf, type PdfDoc } from './doc';

/** A page as a small sheet of paper. It is drawn when it comes into view. */
export const Paper: React.FC<{ doc: PdfDoc; n: number; turn?: number; side?: number; children?: React.ReactNode }> = ({ doc, n, turn = 0, side = 300, children }) => {
  const box = useRef<HTMLSpanElement>(null);
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    let gone = false;
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        doc.art.page(n, side).then((u) => !gone && setSrc(u)).catch(() => undefined);
      },
      { rootMargin: '300px' }
    );
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
    };
  }, [doc, n, side]);
  return <Sheet ref={box} ratio={ratioOf(doc, n)} turn={turn} src={src}>{children}</Sheet>;
};

/** The sheet itself: fits into a square, so turning it never moves the others. */
export const Sheet = React.forwardRef<HTMLSpanElement, { ratio: number; turn?: number; src: string | null; white?: boolean; children?: React.ReactNode }>(({ ratio, turn = 0, src, white, children }, ref) => (
  <span ref={ref} className="pd-box">
    <span
      className="pd-paper"
      data-ready={Boolean(src) || Boolean(white)}
      style={{ aspectRatio: String(ratio), [ratio >= 1 ? 'width' : 'height']: '100%', transform: turn ? `rotate(${turn}deg)` : undefined }}
    >
      {src && <img src={src} alt="" draggable={false} />}
      {children}
    </span>
  </span>
));
Sheet.displayName = 'Sheet';

export interface Tile {
  id: string;
  /** Read aloud and shown while the pointer rests on it. */
  label: string;
}

/**
 * Pages side by side. They change places while one is dragged over them, so the
 * new order is visible before it is let go.
 */
export function PageGrid<T extends Tile>({
  items,
  onMove,
  onPress,
  picked,
  dim,
  render,
  foot,
  tools,
  testId,
  tileTestId,
}: {
  items: T[];
  /** Without it the order is fixed. */
  onMove?: (from: number, to: number) => void;
  onPress?: (item: T, i: number) => void;
  picked?: (item: T, i: number) => boolean;
  dim?: (item: T, i: number) => boolean;
  render: (item: T, i: number) => React.ReactNode;
  foot: (item: T, i: number) => React.ReactNode;
  tools?: (item: T, i: number) => React.ReactNode;
  testId?: string;
  tileTestId?: (i: number) => string;
}): React.ReactElement {
  const held = useRef<string | null>(null);
  // Dealt out one after the other the first time; later pages come at once.
  const dealt = useRef(false);
  useEffect(() => {
    if (items.length) dealt.current = true;
  }, [items.length]);
  const [dragging, setDragging] = useState<string | null>(null);
  // A book of five hundred pages does not need to dance.
  const still = isMotionDisabled() || items.length > 150;
  return (
    <ul className="pd-grid" data-testid={testId}>
      <AnimatePresence mode="popLayout">
        {items.map((item, i) => {
          const on = picked?.(item, i);
          return (
            <motion.li
              key={item.id}
              layout={still ? false : 'position'}
              initial={still ? false : { opacity: 0, scale: 0.92, y: 18, rotateX: -24 }}
              animate={{ opacity: 1, scale: 1, y: 0, rotateX: 0 }}
              exit={still ? undefined : { opacity: 0, scale: 0.86, transition: { duration: 0.14 } }}
              transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick, delay: dealt.current ? 0 : Math.min(i, 14) * 0.028 }}
              className="pd-tile"
              data-picked={on}
              data-dim={dim?.(item, i)}
              data-held={dragging === item.id}
              data-testid={tileTestId?.(i)}
              draggable={Boolean(onMove)}
              onDragStart={(e) => {
                held.current = item.id;
                setDragging(item.id);
                const d = (e as unknown as React.DragEvent).dataTransfer;
                if (d) {
                  d.effectAllowed = 'move';
                  d.setData('text/x-nexus-page', item.id);
                }
              }}
              onDragEnter={() => {
                const from = items.findIndex((x) => x.id === held.current);
                if (from >= 0 && from !== i) onMove?.(from, i);
              }}
              onDragOver={(e) => {
                if (held.current) e.preventDefault();
              }}
              onDragEnd={() => {
                held.current = null;
                setDragging(null);
              }}
            >
              {onPress ? (
                <button type="button" className="pd-press" aria-label={item.label} aria-pressed={on} onClick={() => onPress(item, i)}>
                  {render(item, i)}
                </button>
              ) : (
                <span title={item.label}>{render(item, i)}</span>
              )}
              <span className="pd-foot">{foot(item, i)}</span>
              {tools && <span className="pd-tools">{tools(item, i)}</span>}
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

export function moved<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const copy = [...list];
  copy.splice(to, 0, ...copy.splice(from, 1));
  return copy;
}
