/** NEXUS AI: what was looked for, inside every conversation, with the words marked. */
import React, { useEffect, useState } from 'react';
import { nexusRpc } from '../../api/client';

interface Hit { message_id: string; conversation_id: string; title: string; role: string; at: string; line: string; marks: [number, number][] }
const Marked: React.FC<{ line: string; marks: [number, number][] }> = ({ line, marks }) => {
  const c = [...line], out: React.ReactNode[] = [];
  let at = 0;
  marks.forEach(([a, b], i) => { out.push(c.slice(at, a).join(''), <mark key={i}>{c.slice(a, b).join('')}</mark>); at = b; });
  return <>{out}{c.slice(at).join('')}</>;
};
export const ChatHits: React.FC<{ q: string; onOpen: (conversation: string, message: string) => void }> = ({ q, onOpen }) => {
  const [hits, setHits] = useState<Hit[] | null>(null);
  const want = q.trim();
  useEffect(() => {
    if (want.length < 2) { setHits(null); return undefined; }
    let on = true;
    const t = window.setTimeout(() => void nexusRpc<Hit[]>('ai_search', { q: want }).then((r) => { if (on) setHits(r); }).catch(() => { if (on) setHits([]); }), 160);
    return () => { on = false; window.clearTimeout(t); };
  }, [want]);
  if (!hits) return null;
  return (
    <>
      <li className="ai-day">{hits.length ? `In the messages, ${hits.length >= 60 ? 'the last 60' : hits.length}` : 'Not in any message'}</li>
      {hits.map((h) => (
        <li key={h.message_id} data-testid="ai-hit" className="ai-hit">
          <button type="button" onClick={() => onOpen(h.conversation_id, h.message_id)}><strong>{h.title}</strong><small><Marked line={h.line} marks={h.marks} /></small></button>
        </li>
      ))}
    </>
  );
};
