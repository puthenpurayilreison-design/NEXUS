/** Study: one question at a time. What is not known is explained and comes back a little later, until it is known. */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Check, CircleHelp, MessageCircle, Quote, Sparkles, Volume2, VolumeX, X } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, isMotionDisabled } from '../../components/GlassUI';
import { Busy } from '../../components/sea';
import { sparks } from '../../utils/sparks';
import { hush, speak, useSpeaking } from '../../utils/speak';
import { Gauge } from './Gauge';
import { inDays, many, type Graded, type StudyCard, type Verdict } from './api';

interface Props {
  cards: StudyCard[];
  title: string;
  lang: string;
  notify: (m: string, tone?: 'success' | 'error' | 'info') => void;
  onDone: () => void;
  /** "Ask in the chat": what was asked and what the answer is. */
  onChat: (text: string) => void;
}
type Told = Verdict & { graded: Graded };
const LOOK: Record<Verdict['verdict'], { say: string; icon: React.FC<{ size?: number }> }> = {
  right: { say: 'Right', icon: Check },
  partly: { say: 'Almost', icon: CircleHelp },
  wrong: { say: 'Not yet', icon: X },
  unknown: { say: 'Here it is', icon: Sparkles },
};
const GRADE = { right: 3, partly: 2, wrong: 1, unknown: 1 } as const;

/** Reads a question or an answer aloud. */
export const Aloud: React.FC<{ id: string; text: string; lang: string; notify: Props['notify'] }> = ({ id, text, lang, notify }) => {
  const on = useSpeaking() === id;
  return <button type="button" className="nx-icon-btn" data-testid="study-aloud" aria-pressed={on} aria-label={on ? 'Stop reading' : 'Read aloud'} title={on ? 'Stop reading' : 'Read aloud'} onClick={() => void speak(id, text, lang).then((why) => { if (why) notify(why, 'info'); })}>{on ? <VolumeX size={17} /> : <Volume2 size={17} />}</button>;
};

export const Session: React.FC<Props> = ({ cards, title, lang, notify, onDone, onChat }) => {
  const still = isMotionDisabled();
  const [queue, setQueue] = useState(cards);
  const [text, setText] = useState('');
  const [told, setTold] = useState<Told | null>(null);
  const [busy, setBusy] = useState<'judge' | 'explain' | null>(null);
  const [simple, setSimple] = useState<string | null>(null);
  /** Known at the first try, or only later. */
  const [first, setFirst] = useState<Record<string, boolean>>({});
  const [next, setNext] = useState<Record<string, number>>({});
  const box = useRef<HTMLTextAreaElement>(null), go = useRef<HTMLButtonElement>(null), spark = useRef<HTMLCanvasElement>(null);
  const card = queue[0], all = cards.length, done = useMemo(() => all - new Set(queue.map((c) => c.id)).size, [queue, all]);
  const nth = useRef(0);
  useEffect(() => () => hush(), []);
  useEffect(() => { if (!told) box.current?.focus({ preventScroll: true }); else go.current?.focus({ preventScroll: true }); }, [told, card]);

  const settle = (v: Verdict, graded: Graded) => {
    setTold({ ...v, graded });
    setNext((n) => ({ ...n, [card.id]: graded.wait }));
    setFirst((f) => (card.id in f ? f : { ...f, [card.id]: graded.grade >= 2 }));
    if (v.verdict === 'right' && !still) window.setTimeout(() => sparks(spark.current, ['#34c759', '#5ad1ff', '#ffd60a'], 74), 60);
  };
  const answer = async (given: string) => {
    if (busy || told) return;
    hush();
    setBusy('judge');
    try {
      const v = await nexusRpc<Verdict>('study_judge', { id: card.id, answer: given });
      settle(v, await nexusRpc<Graded>('study_grade', { id: card.id, grade: GRADE[v.verdict] }));
    } catch (e) { notify(e instanceof Error ? e.message : String(e), 'error'); }
    setBusy(null);
  };
  /** The last word is of who answers. */
  const instead = async (grade: number) => {
    if (!told) return;
    try {
      const graded = await nexusRpc<Graded>('study_regrade', { log: told.graded.log, grade });
      setTold({ ...told, verdict: grade >= 3 ? 'right' : grade === 2 ? 'partly' : 'wrong', say: '', missing: [], by: 'you', note: null, graded });
      setNext((n) => ({ ...n, [card.id]: graded.wait }));
      setFirst((f) => ({ ...f, [card.id]: grade >= 2 }));
    } catch (e) { notify(e instanceof Error ? e.message : String(e), 'error'); }
  };
  const onward = () => {
    hush();
    const again = told && told.graded.grade === 1;
    nth.current += 1;
    setQueue((q) => { const [c, ...rest] = q; if (!again) return rest; const at = Math.min(rest.length, 3); return [...rest.slice(0, at), c, ...rest.slice(at)]; });
    // The next question does not wait for the words about this one.
    setTold(null); setText(''); setSimple(null); setBusy(null);
  };
  const explain = async () => {
    const mine = nth.current;
    setBusy('explain');
    try { const { simple: words } = await nexusRpc<{ simple: string }>('study_explain', { id: card.id }); if (mine === nth.current) setSimple(words); }
    catch (e) { if (mine === nth.current) notify(e instanceof Error ? e.message : String(e), 'error'); }
    if (mine === nth.current) setBusy(null);
  };

  if (!card) {
    const ids = Object.keys(first), good = ids.filter((i) => first[i]).length;
    const soon = Object.values(next).filter((n) => n > 0);
    return (
      <div className="sy-end" data-testid="study-end">
        <Gauge size={148} stroke={12} share={good / Math.max(1, ids.length)} label={`${good} of ${ids.length} known at the first try`}><strong>{good}<small>/{ids.length}</small></strong></Gauge>
        <h3>{good === ids.length ? 'All of them, at the first try' : 'Done for now'}</h3>
        <p>{good === ids.length ? 'You knew every one.' : `${many(good, 'question')} known at once, ${ids.length - good} learned on the way.`}{soon.length > 0 && ` The first ones come back ${inDays(Math.min(...soon))}.`}</p>
        <GlassButton variant="primary" size="lg" testId="study-end-close" onClick={onDone}>Done</GlassButton>
      </div>
    );
  }
  const look = told && LOOK[told.verdict], explained = simple ?? card.simple;
  // What has to be read first after "I do not know" is the answer in simple words.
  const open = told && told.verdict !== 'right';
  return (
    <div className="sy-session" data-testid="study-session">
      <div className="sy-bar">
        <i><i style={{ transform: `scaleX(${(done + (told && told.graded.grade > 1 ? 1 : 0)) / Math.max(1, all)})` }} /></i>
        <span data-testid="study-count">{Math.min(all, done + 1)} of {all}</span>
      </div>
      <AnimatePresence mode="popLayout" initial={false}>
        <motion.article
          key={`${card.id}-${nth.current}`}
          className="sy-card"
          data-verdict={told?.verdict}
          initial={still ? false : { opacity: 0, x: 70, rotate: 1.4, scale: 0.97 }}
          animate={{ opacity: 1, x: 0, rotate: 0, scale: 1 }}
          exit={still ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, x: -90, rotate: -2, scale: 0.96, transition: { duration: 0.2, ease: [0.32, 0.72, 0, 1] } }}
          transition={still ? { duration: 0 } : { type: 'spring', stiffness: 320, damping: 32 }}
        >
          <canvas ref={spark} aria-hidden="true" />
          <header><small>{title}</small><Aloud id={`q-${card.id}`} text={card.question} lang={lang} notify={notify} /></header>
          <h3 data-testid="study-question">{card.question}</h3>
          {told && look && (
            <motion.div className="sy-told" data-testid="study-told" role="status" initial={still ? false : { opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={still ? { duration: 0 } : { type: 'spring', stiffness: 300, damping: 30 }}>
              <p className="sy-mark" data-testid="study-verdict"><i><look.icon size={15} /></i>{look.say}</p>
              {told.say && <p>{told.say}</p>}
              {told.missing.length > 0 && <p className="sy-small">You did not say: {told.missing.join(', ')}.</p>}
              <div className="sy-answer"><strong data-testid="study-answer">{card.answer}</strong><Aloud id={`a-${card.id}`} text={`${card.answer} ${explained}`} lang={lang} notify={notify} /></div>
              {explained && explained !== card.answer && (open || simple) && <p data-testid="study-simple">{explained}</p>}
              {card.quote && (open || card.kind === 'gap') && <blockquote><Quote size={14} />{card.quote}</blockquote>}
              {told.note && <p className="sy-small">{told.note} So the words of your answer were compared.</p>}
            </motion.div>
          )}
        </motion.article>
      </AnimatePresence>
      {!told ? (
        <form className="sy-write" onSubmit={(e) => { e.preventDefault(); void answer(text); }}>
          <textarea ref={box} rows={2} data-testid="study-input" aria-label="Your answer" placeholder="Your answer, in your own words" value={text} disabled={busy !== null} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (text.trim()) void answer(text); } }} />
          <div>
            <GlassButton size="lg" testId="study-unknown" disabled={busy !== null} onClick={() => void answer('')}>I do not know</GlassButton>
            <GlassButton size="lg" variant="primary" type="submit" testId="study-check" disabled={!text.trim() || busy !== null}>{busy ? <><Busy size={16} /> Checking</> : 'Check'}</GlassButton>
          </div>
        </form>
      ) : (
        <div className="sy-after">
          <div>
            {told.verdict !== 'right' && <button type="button" className="rw-btn" data-testid="study-knew" onClick={() => void instead(3)}>I knew it</button>}
            {told.verdict === 'right' && <button type="button" className="rw-btn" data-testid="study-lucky" onClick={() => void instead(1)}>Ask me again</button>}
            {told.verdict === 'right' && <button type="button" className="rw-btn" data-testid="study-easy" aria-pressed={told.graded.grade === 4} onClick={() => void instead(4)}>Very easy</button>}
            <button type="button" className="rw-btn" data-testid="study-explain" disabled={busy !== null} onClick={() => void explain()}>{busy === 'explain' ? <Busy size={14} /> : <Sparkles size={14} />} Simpler</button>
            <button type="button" className="rw-btn" data-testid="study-chat" onClick={() => onChat(`${card.question}\n\n${card.answer}`)}><MessageCircle size={14} /> Ask about it</button>
          </div>
          <p className="sy-small">{told.graded.grade === 1 ? 'It comes back in a moment.' : `It comes back ${inDays(told.graded.wait)}.`}</p>
          <button ref={go} type="button" className="sy-next" data-testid="study-next" onClick={onward}>Next <ArrowRight size={18} /></button>
        </div>
      )}
    </div>
  );
};
