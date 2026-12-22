import React from 'react';
import { SPRING } from '../../utils/motion';
import { motion } from 'framer-motion';
import { Check, Download, FolderOpen } from 'lucide-react';
import { formatBytes, openOutputFile, revealOutputFile, saveOutputFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import type { QuickLookItem } from '../../components/QuickLook';
import { isMotionDisabled } from '../../utils/motion';
import { said, type Notify } from '../files/JobList';

export interface Made {
  path: string;
  name: string;
  size: number;
  /** "12 pages", "3 files". */
  note: string;
}

export const openMade = (m: { path: string; name: string; size?: number }, look: (i: QuickLookItem) => void, notify: Notify): void => {
  if (/\.pdf$/i.test(m.name)) look({ path: m.path, title: m.name, size: m.size });
  else void openOutputFile(m.path).catch((e: unknown) => notify(said(e, 'The file could not be opened.'), 'error'));
};

export const madeActions = (m: { path: string; name: string }, notify: Notify) => [
  { id: 'folder', label: 'Show in folder', icon: FolderOpen, run: () => void revealOutputFile(m.path).then((ok) => ok || notify('The folder could not be opened.', 'error')) },
  { id: 'copy', label: 'Save a copy', icon: Download, run: () => void saveOutputFile(m.path, m.name).then((ok) => ok || notify('The file is not there any more.', 'error')) },
];

/** What has just been made, with the one thing people do next. */
export const ResultBar: React.FC<{ made: Made; look: (i: QuickLookItem) => void; notify: Notify; testId?: string; openTestId?: string }> = ({ made, look, notify, testId, openTestId }) => (
  <motion.div
    key={made.path}
    className="pd-made"
    data-testid={testId}
    initial={isMotionDisabled() ? false : { opacity: 0, y: 14, scale: 0.98 }}
    animate={{ opacity: 1, y: 0, scale: 1 }}
    transition={{ type: 'spring', ...SPRING.move }}
    role="status"
  >
    <i>
      <Check className="w-4 h-4" strokeWidth={3} />
    </i>
    <span>
      <strong title={made.name}>{made.name}</strong>
      <small>{[made.note, formatBytes(made.size)].filter(Boolean).join(', ')}</small>
    </span>
    <button type="button" className="md-open" data-testid={openTestId} onClick={() => openMade(made, look, notify)}>
      Open
    </button>
    <ActionMenu label={`More for ${made.name}`} actions={madeActions(made, notify)} />
  </motion.div>
);
