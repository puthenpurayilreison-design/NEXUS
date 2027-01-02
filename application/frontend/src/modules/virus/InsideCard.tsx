/** Virus Total › what lies in an archive: every file that can run with what was seen in it, and the field for the password of a locked one. */
import React, { useState } from 'react';
import { AppWindow, CircleCheck, CircleHelp, Info, LockKeyhole, OctagonAlert, type LucideIcon } from 'lucide-react';
import { formatBytes } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { hitsOf, many, type Inside, type Thing } from './look';

/** What is said about one of them, in a line. Red is decided by the engine: here it is only what was found. */
const about = (t: Thing): { tone?: 'bad' | 'odd' | 'good'; icon: LucideIcon; text: string } => {
  const v = t.virustotal, hits = hitsOf(v), sign = t.signs.find((s) => s.weight !== 'note');
  const asked = v?.state === 'known' ? (hits ? `${hits} of ${v.of} antiviruses speak against it` : `None of ${v.of} antiviruses found anything`) : v?.state === 'unknown' ? 'VirusTotal has never seen it' : '';
  const text = [sign?.text, asked].filter(Boolean).join('. ');
  if (sign?.weight === 'bad') return { tone: 'bad', icon: OctagonAlert, text };
  if (sign || hits) return { tone: 'odd', icon: CircleHelp, text };
  if (t.kind === 'Locked') return { tone: 'odd', icon: LockKeyhole, text: 'Locked: only its name can be read' };
  return v?.state === 'known' ? { tone: 'good', icon: CircleCheck, text } : { icon: AppWindow, text: text || 'Nothing strange in it' };
};

export const InsideCard: React.FC<{ i: Inside; onUnlock: (password: string) => Promise<string> }> = ({ i, onUnlock }) => {
  const [all, setAll] = useState(false), [word, setWord] = useState(''), [busy, setBusy] = useState(false), [bad, setBad] = useState('');
  const open = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true); setBad('');
    const wrong = await onUnlock(word);
    setBusy(false); setBad(wrong);
    if (!wrong) setWord('');
  };
  return (
    <section className="nx-card vx-part" data-testid="vx-inside">
      <h4>What is in it</h4>
      <p className="vx-calm" data-open={!i.whole || undefined}>{i.whole ? <CircleCheck size={16} /> : <Info size={16} />}<span>{i.looked ? `${many(i.looked, 'file')} read${i.whole ? ', one by one' : ', not all of them'}.` : i.whole ? 'It is empty.' : 'Nothing in it could be read.'}{i.why ? ` ${i.why.replace(/\.$/, '')}.` : ''}</span></p>
      {i.things.length > 0 && (
        <ul className="vx-in">{(all ? i.things : i.things.slice(0, 5)).map((t) => { const { tone, icon: Icon, text } = about(t); return <li key={t.name} data-tone={tone}><Icon size={16} /><span><b>{t.name}</b><small>{[t.size > 0 && formatBytes(t.size), text].filter(Boolean).join(', ')}</small></span></li>; })}</ul>
      )}
      {i.things.length > 5 && <button type="button" className="vx-more" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Fewer' : `All ${i.things.length}`}</button>}
      {i.locked && (
        <form className="vx-lock" onSubmit={(e) => void open(e)}>
          <label className="pd-field"><span>Its password</span><input type="text" value={word} onChange={(e) => setWord(e.target.value)} placeholder="Nothing in it is started" autoComplete="off" spellCheck={false} data-testid="vx-password" /></label>
          <GlassButton type="submit" loading={busy} disabled={!word} testId="vx-unlock"><LockKeyhole className="w-4 h-4" /> Look inside</GlassButton>
          {bad && <p className="vx-bad" role="alert">{bad}</p>}
        </form>
      )}
    </section>
  );
};
