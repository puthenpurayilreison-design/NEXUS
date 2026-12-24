/** Every link that was made: what it holds, until when, and what can be done with it. */
import React from 'react';
import { Copy, Link2, LockKeyhole, MessageSquareText, QrCode, RotateCcw, Trash2 } from 'lucide-react';
import { formatBytes, formatEta, formatSpeed, nexusRpc } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { Row } from '../../components/Rows';
import { Tide } from '../../components/sea';
import { message, until, type Transfer } from './model';

const WORD: Record<string, string> = { ready: 'Ready', expired: 'Expired', deleted: 'Deleted', failed: 'Not sent', cancelled: 'Stopped' };
const DOING: Record<string, string> = { packing: 'Packing', locking: 'Locking', uploading: 'Sending', line: 'Waiting for the line. It goes on by itself.' };

export const Job: React.FC<{ r: Transfer; act: (fn: () => Promise<unknown>) => void; copy: (text: string, what?: string) => Promise<void>; onTicket: (r: Transfer) => void; onDelete: (r: Transfer) => void; onAgain: (r: Transfer) => void }> = ({ r, act, copy, onTicket, onDelete, onAgain }) => {
  const going = r.status === 'uploading', ready = r.status === 'ready' && Boolean(r.share);
  return (
    <div className="tr-job" data-testid={`transfers-job-${r.id}`} data-status={r.status}>
      <Row
        title={<>{r.locked && <LockKeyhole size={14} aria-label="Locked with a password" />}{r.name}</>}
        note={[r.files > 1 && `${r.files} files`, formatBytes(r.size), r.service === 'pixeldrain' ? 'Pixeldrain' : 'Litterbox', going ? '' : WORD[r.status] ?? r.status].filter(Boolean).join(', ')}
      >
        {ready && <button type="button" className="rw-btn" data-testid="transfers-copy-row" onClick={() => act(() => copy(r.share!))}><Copy size={14} /> Copy link</button>}
        {r.again && !going && !ready && <button type="button" className="rw-btn" data-testid="transfers-again" onClick={() => onAgain(r)}><RotateCcw size={14} /> Send again</button>}
        <ActionMenu
          label={`Actions for ${r.name}`}
          testId="transfers-actions"
          actions={[
            ...(ready ? [
              { id: 'qr', label: 'Show QR', icon: QrCode, run: () => onTicket(r) },
              { id: 'message', label: 'Copy with a few words', icon: MessageSquareText, run: () => act(() => copy(message(r), 'Message copied')) },
              ...(r.direct && r.direct !== r.share ? [{ id: 'direct', label: 'Copy direct link', icon: Link2, run: () => act(() => copy(r.direct!)) }] : []),
            ] : []),
            going
              ? { id: 'cancel', label: 'Cancel', icon: Trash2, run: () => act(() => nexusRpc('transfers_cancel', { id: r.id })) }
              : { id: 'delete', label: 'Delete', icon: Trash2, danger: true, apart: ready, run: () => onDelete(r) },
          ]}
        />
      </Row>
      {going && (
        <div className="tr-progress" data-phase={r.phase ?? undefined}>
          <Tide label={DOING[r.phase ?? ''] ?? 'Sending'} share={r.phase === 'line' || !r.total ? null : r.sent / r.total} testId="transfers-progress" />
          <small>{r.phase === 'line' ? DOING.line : [`${DOING[r.phase ?? ''] ?? 'Sending'} ${formatBytes(r.sent)} of ${formatBytes(r.total || r.size)}`, r.speed_bps ? formatSpeed(r.speed_bps) : '', r.speed_bps && r.total > r.sent ? `${formatEta(Math.ceil((r.total - r.sent) / r.speed_bps))} left` : ''].filter(Boolean).join(', ')}</small>
          <button type="button" className="rw-btn tr-cancel" data-testid="transfers-cancel" onClick={() => act(() => nexusRpc('transfers_cancel', { id: r.id }))}>Cancel</button>
        </div>
      )}
      {r.status === 'ready' && r.expires && <small className="tr-until">Until {until(r.expires)}</small>}
      {r.error && <small className="tr-wrong">{r.error}</small>}
    </div>
  );
};
