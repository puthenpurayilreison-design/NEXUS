import React, { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { isMotionDisabled } from '../../utils/motion';
import type { Kind } from './formats';

/** A step every `ms`, as long as somebody can see it. */
function useSteps(ms: number, run: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!run || isMotionDisabled()) return undefined;
    const id = window.setInterval(() => {
      if (!document.hidden) setN((x) => x + 1);
    }, ms);
    return () => window.clearInterval(id);
  }, [ms, run]);
  return n;
}

const Face: React.FC<{ kind: Kind; ext: string; back?: boolean }> = ({ kind, ext, back }) => (
  <span className="fw-face" data-kind={kind} data-back={back}>
    <i />
    <i />
    <i />
    <b>{ext}</b>
  </span>
);

const FLIPS: [Kind, string, string][] = [
  ['video', 'MOV', 'MP4'],
  ['image', 'PNG', 'JPG'],
  ['audio', 'WAV', 'MP3'],
  ['document', 'DOCX', 'PDF'],
];

const PICTURES = ['JPG', 'PNG', 'WEBP', 'TIFF'];

/** One sheet, two sides: the same file in another format. */
export const FlipScene: React.FC<{ waiting: string[] | null; only?: 'image' | 'pdf'; to?: string }> = ({ waiting, only, to: goal }) => {
  const still = isMotionDisabled();
  const n = useSteps(1700, waiting === null);
  const at = Math.floor(n / 2);
  const [kind, from, to]: [Kind, string, string] =
    only === 'image' ? ['image', PICTURES[at % 4], goal ?? 'PDF'] : only === 'pdf' ? ['document', 'PDF', PICTURES[at % 3]] : FLIPS[at % FLIPS.length];
  if (waiting) return <WaitingScene types={waiting} />;
  return (
    <div className="fw-scene" aria-hidden="true">
      {still ? (
        <div className="fw-pair">
          <Face kind={kind} ext={from} />
          <Face kind={kind} ext={to} />
        </div>
      ) : (
        <AnimatePresence initial={false}>
          <motion.div
            key={at}
            className="fw-sheet"
            initial={{ x: -74, opacity: 0, rotate: -7 }}
            animate={{ x: 0, opacity: 1, rotate: 0 }}
            exit={{ x: 74, opacity: 0, rotate: 7 }}
            transition={{ type: 'spring', stiffness: 210, damping: 24 }}
          >
            <motion.div className="fw-flip" animate={{ rotateY: n % 2 ? 180 : 0 }} transition={{ type: 'spring', stiffness: 120, damping: 15 }}>
              <Face kind={kind} ext={from} />
              <Face kind={kind} ext={to} back />
            </motion.div>
          </motion.div>
        </AnimatePresence>
      )}
    </div>
  );
};

const PRESSED: [Kind, string][] = [
  ['image', 'JPG'],
  ['document', 'PDF'],
  ['video', 'MP4'],
  ['archive', 'ZIP'],
];

/** The same sheet between two plates: less of it, the same file. */
export const PressScene: React.FC<{ waiting: string[] | null }> = ({ waiting }) => {
  const still = isMotionDisabled();
  const n = useSteps(1500, waiting === null);
  const at = Math.floor(n / 2);
  const tight = still || n % 2 === 1;
  const [kind, ext] = PRESSED[at % PRESSED.length];
  if (waiting) return <WaitingScene types={waiting} />;
  const spring = { type: 'spring' as const, stiffness: 260, damping: 22 };
  return (
    <div className="fw-scene" data-press="true" aria-hidden="true">
      <motion.span className="fw-plate" initial={false} animate={{ y: tight ? 26 : 0 }} transition={spring} />
      <AnimatePresence initial={false}>
        <motion.div
          key={at}
          className="fw-sheet"
          initial={still ? false : { x: -90, opacity: 0 }}
          animate={{ x: 0, opacity: 1 }}
          exit={still ? undefined : { x: 90, opacity: 0 }}
          transition={{ type: 'spring', stiffness: 210, damping: 25 }}
        >
          <motion.div className="fw-squeeze" initial={false} animate={{ scaleY: tight ? 0.58 : 1, scaleX: tight ? 1.05 : 1 }} transition={spring}>
            <Face kind={kind} ext={ext} />
          </motion.div>
        </motion.div>
      </AnimatePresence>
      <motion.span className="fw-plate" initial={false} animate={{ y: tight ? -26 : 0 }} transition={spring} />
    </div>
  );
};

const FROM_MIME: Record<string, string> = {
  quicktime: 'MOV',
  'x-matroska': 'MKV',
  mpeg: 'MP3',
  'x-m4a': 'M4A',
  jpeg: 'JPG',
  'svg+xml': 'SVG',
  plain: 'TXT',
  'zip-compressed': 'ZIP',
  'x-zip-compressed': 'ZIP',
  'x-7z-compressed': '7Z',
  'x-tar': 'TAR',
  'vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
  'x-msvideo': 'AVI',
};

function readType(mime: string): [Kind, string] {
  const [top, sub = ''] = mime.split('/');
  const ext = FROM_MIME[sub] ?? (/^[a-z0-9]{2,4}$/.test(sub) ? sub.toUpperCase() : '');
  if (top === 'video' || top === 'audio' || top === 'image') return [top, ext];
  if (/zip|7z|tar|rar/.test(sub)) return ['archive', ext];
  if (mime) return ['document', ext];
  return ['other', ''];
}

/** The files that hang over the page right now, as sheets of their own kind. */
const WaitingScene: React.FC<{ types: string[] }> = ({ types }) => {
  const still = isMotionDisabled();
  const shown = types.slice(0, 3).map(readType);
  return (
    <div className="fw-scene" data-waiting="true" aria-hidden="true">
      {shown.map(([kind, ext], i) => (
        <motion.div
          key={i}
          className="fw-sheet"
          initial={still ? false : { y: -34, opacity: 0, scale: 0.9 }}
          animate={{ y: -6, opacity: 1, scale: 1, x: (i - (shown.length - 1) / 2) * 34, rotate: (i - (shown.length - 1) / 2) * 7 }}
          transition={{ type: 'spring', stiffness: 320, damping: 20, delay: i * 0.03 }}
        >
          <Face kind={kind} ext={ext} />
        </motion.div>
      ))}
      {types.length > 1 && <span className="fw-count">{types.length}</span>}
    </div>
  );
};
