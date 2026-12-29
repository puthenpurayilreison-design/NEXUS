import React, { useState } from 'react';
import { ChevronDown, RotateCcw, Trash2 } from 'lucide-react';
import type { CleanerBatch } from '../../types/nexus';
import { formatBytes, nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { said, type Notify } from '../files/JobList';
import { folderOf } from './kinds';
import { LANG } from '../../utils/lang';

const when = (iso: string): string => {
  const d = new Date(iso);
  const day = new Date(d).setHours(0, 0, 0, 0);
  const now = new Date().setHours(0, 0, 0, 0);
  const time = d.toLocaleTimeString(LANG, { hour: '2-digit', minute: '2-digit' });
  return day === now ? `Today at ${time}` : day === now - 86_400_000 ? `Yesterday at ${time}` : d.toLocaleDateString(LANG, { day: 'numeric', month: 'long', year: 'numeric' });
};

/** What was removed, what still lies in the bin, and the way back. */
export const BinTab: React.FC<{
  bin: { items: number; bytes: number } | null;
  batches: CleanerBatch[];
  notify: Notify;
  onUndo: (batch: string) => Promise<boolean>;
  /** Being emptied now. */
  emptying: boolean;
  onEmpty: () => void;
  onChanged: () => Promise<void>;
}> = ({ bin, batches, notify, onUndo, emptying, onEmpty, onChanged }) => {
  const [busy, setBusy] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const single = async (id: string) => {
    setBusy(id);
    try {
      await nexusRpc('cleaner_restore', { id });
      notify('It is back in its place.', 'success');
    } catch (e: unknown) {
      notify(said(e, 'It could not be brought back.'), 'error');
    } finally {
      setBusy(null);
      await onChanged();
    }
  };
  return (
    <>
      <div className="nx-card cl-act" data-testid="cleaner-bin" aria-busy={emptying}>
        <span>
          <strong>{emptying ? 'Emptying the Recycle Bin' : bin ? (bin.items ? `${formatBytes(bin.bytes)} in the Recycle Bin` : 'The Recycle Bin is empty') : 'Recycle Bin'}</strong>
          <small>{emptying && bin?.items ? `${bin.items === 1 ? 'One thing' : `${bin.items.toLocaleString(LANG)} things`}, ${formatBytes(bin.bytes)}. You can go on with something else` : bin?.items ? `${bin.items === 1 ? 'One thing lies' : `${bin.items.toLocaleString(LANG)} things lie`} in it, also from other programs` : 'Your own files go there first when NEXUS removes them'}</small>
        </span>
        <GlassButton disabled={!bin?.items} loading={emptying} onClick={onEmpty} testId="cleaner-empty-bin-btn">
          <Trash2 className="w-4 h-4" /> Empty it
        </GlassButton>
      </div>
      {batches.length === 0 ? (
        <div className="nx-card md-empty">
          <RotateCcw className="w-9 h-9" strokeWidth={1.5} />
          <h3>Nothing removed yet</h3>
          <p>Every clean-up is listed here, so you can take it back.</p>
        </div>
      ) : (
        <ul className="nx-card cl-log" data-testid="cleaner-history-view">
          {batches.map((b) => {
            const back = b.items.some((i) => i.restorable);
            return (
              <li key={b.id}>
                <div>
                  <button type="button" aria-expanded={open === b.id} onClick={() => setOpen(open === b.id ? null : b.id)}>
                    <ChevronDown className="w-4 h-4 cl-chevron" />
                    <span>
                      <strong>{when(b.created_at)}</strong>
                      <small>
                        {b.count === 0
                          ? `${b.restored === 1 ? '1 file' : `${b.restored.toLocaleString(LANG)} files`} brought back`
                          : `${b.count === 1 ? '1 file' : `${b.count.toLocaleString(LANG)} files`}, ${formatBytes(b.bytes)}${b.restored ? `, ${b.restored.toLocaleString(LANG)} brought back` : ''}`}
                      </small>
                    </span>
                  </button>
                  {back ? (
                    <GlassButton
                      size="sm"
                      loading={busy === b.id}
                      testId="cleaner-restore-btn"
                      onClick={() => {
                        setBusy(b.id);
                        void onUndo(b.id).finally(() => setBusy(null));
                      }}
                    >
                      <RotateCcw className="w-4 h-4" /> Bring all back
                    </GlassButton>
                  ) : (
                    <em>{b.count ? 'Gone for good' : ''}</em>
                  )}
                </div>
                {open === b.id && (
                  <ul className="cl-files">
                    {b.items.map((i) => (
                      <li key={i.id} data-testid={`cleaner-history-row-${i.status}`}>
                        <span>
                          <strong title={i.original_path}>{i.item_name}</strong>
                          <small>{folderOf(i.original_path)}</small>
                        </span>
                        <em>{i.status === 'restored' ? 'back' : formatBytes(i.size_bytes)}</em>
                        {i.restorable && (
                          <button type="button" className="nx-icon-btn" disabled={busy !== null} aria-label={`Bring ${i.item_name} back`} title="Bring back" onClick={() => void single(i.id)}>
                            <RotateCcw className="w-4 h-4" />
                          </button>
                        )}
                      </li>
                    ))}
                    {b.count + b.restored > b.items.length && <li className="cl-rest">and {(b.count + b.restored - b.items.length).toLocaleString(LANG)} more, all smaller</li>}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
};
