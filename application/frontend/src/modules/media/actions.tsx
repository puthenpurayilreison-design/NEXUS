import React, { useState } from 'react';
import { Copy, Download, ExternalLink, FolderOpen, ListX, RotateCcw, Send, Trash2 } from 'lucide-react';
import type { MediaHistoryEntry } from '../../types/nexus';
import { copyTextToClipboard, formatBytes, openExternalUrl, openOutputFile, revealOutputFile, saveOutputFile } from '../../api/client';
import { ConfirmDialog } from '../../components/GlassUI';
import type { MenuAction } from '../../components/ActionMenu';
import { removeMedia, retryMedia } from './mediaStore';
import { onPhone } from '../../utils/phone';

import { nextActions } from '../../components/NextSteps';
import { offerTransfer } from '../../utils/handoff';

export type Notify = (msg: string, tone?: 'success' | 'error' | 'info') => void;

const said = (e: unknown, other: string) => (e instanceof Error ? e.message : other);

export function again(e: MediaHistoryEntry, notify: Notify): void {
  retryMedia(e.id).catch((x: unknown) => notify(said(x, 'It could not be started again.'), 'error'));
}

/** Everything that can be done with one entry, in the order of use. */
export function entryActions(e: MediaHistoryEntry, notify: Notify, askDelete: (e: MediaHistoryEntry) => void): MenuAction[] {
  const here = e.status === 'completed' && e.output_path && !e.file_missing;
  const path = e.output_path ?? '';
  const list: MenuAction[] = [];
  if (here) {
    list.push(
      { id: 'open', label: onPhone ? 'Play' : 'Open in your player', icon: ExternalLink, run: () => void openOutputFile(path).catch((x: unknown) => notify(said(x, 'The file could not be opened.'), 'error')) },
      { id: 'transfer', label: 'Send with Transfers', icon: Send, run: () => offerTransfer(path,path.split(/[\\/]/).pop() || e.title,e.size_bytes ?? null) },
      { id: 'folder', label: onPhone ? 'Save to this phone' : 'Show in folder', icon: FolderOpen, run: () => void revealOutputFile(path).then((ok) => ok || notify('The folder could not be opened.', 'error')) },
      ...(onPhone ? [] : [{ id: 'copy', label: 'Save a copy', icon: Download, run: () => void saveOutputFile(path, path.split(/[\\/]/).pop()).then((ok) => ok || notify('The file is not there any more.', 'error')) }])
    );
  }
  if (here) list.push(...nextActions({ path, name: path.split(/[\\/]/).pop() || e.title, size: e.size_bytes }, 'media', notify, 2).filter((a) => a.id !== 'next-share'));
  list.push(
    { id: 'again', label: here ? 'Download again' : 'Try again', icon: RotateCcw, apart: Boolean(here), run: () => again(e, notify) },
    { id: 'page', label: 'Open the page', icon: ExternalLink, run: () => openExternalUrl(e.source_url) },
    { id: 'link', label: 'Copy the link', icon: Copy, run: () => void copyTextToClipboard(e.source_url).then((ok) => notify(ok ? 'Link copied.' : 'The link could not be copied.', ok ? 'success' : 'error')) },
    { id: 'remove', label: 'Remove from the list', icon: ListX, apart: true, run: () => void removeMedia(e.id, false).catch((x: unknown) => notify(said(x, 'It could not be removed.'), 'error')) }
  );
  if (here) list.push({ id: 'delete', label: 'Delete the file', icon: Trash2, danger: true, run: () => askDelete(e) });
  return list;
}

export const DeleteDialog: React.FC<{ entry: MediaHistoryEntry | null; onClose: () => void; notify: Notify }> = ({ entry, onClose, notify }) => {
  // The text stays while the dialog fades out.
  const [shown, setShown] = useState<MediaHistoryEntry | null>(entry);
  if (entry && entry !== shown) setShown(entry);
  return (
    <ConfirmDialog
      open={entry !== null}
      title="Delete this file?"
      message={`“${shown?.title ?? ''}”${shown?.size_bytes ? ` (${formatBytes(shown.size_bytes)})` : ''} goes to the recycle bin and leaves the library.`}
      confirmLabel="Delete the file"
      cancelLabel="Keep it"
      confirmTestId="media-delete-confirm"
      onCancel={onClose}
      onConfirm={() => {
        if (!shown) return;
        removeMedia(shown.id, true)
          .then((gone) => notify(gone ? 'The file is in the recycle bin.' : 'Removed from the list. The file was already gone.', 'success'))
          .catch((x: unknown) => notify(said(x, 'The file could not be deleted.'), 'error'));
      }}
    />
  );
};
