/** PDF Studio: a locked PDF was dropped on one of its tools. Its password is asked for once, and never kept. */
import React, { useEffect, useState } from 'react';
import { GlassButton, GlassModal } from '../../components/GlassUI';
import { Secret } from '../../components/Secret';

interface Asked { name: string; wrong: boolean; answer: (p: string | null) => void }
let show: ((a: Asked | null) => void) | null = null;
/** The password somebody types, or `null` when they would rather not. */
export const askPassword = (name: string, wrong: boolean): Promise<string | null> => new Promise((answer) => { if (show) show({ name, wrong, answer }); else answer(null); });

export const AskPassword: React.FC = () => {
  const [now, setNow] = useState<Asked | null>(null), [text, setText] = useState('');
  useEffect(() => { show = (a) => { setText(''); setNow(a); }; return () => { show = null; }; }, []);
  const end = (p: string | null) => { now?.answer(p); setNow(null); };
  return (
    <GlassModal open={now !== null} title="This PDF is locked" subtitle={now?.name} onClose={() => end(null)} testId="pdf-ask-password" unsaved={false}>
      <form className="pl-ask" onSubmit={(e) => { e.preventDefault(); if (text) end(text); }}>
        <Secret auto label="Its password" testId="pdf-ask-input" value={text} onChange={setText} bad={now?.wrong} />
        <p data-tone={now?.wrong ? 'bad' : undefined}>{now?.wrong ? 'This is not its password. Try again.' : 'It is only used to open the file here. What you make from it is not locked.'}</p>
        <GlassButton variant="primary" type="submit" testId="pdf-ask-open" disabled={!text}>Open it</GlassButton>
      </form>
    </GlassModal>
  );
};
