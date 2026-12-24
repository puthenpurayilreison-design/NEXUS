/** Study: the questions as cards to turn over, for who wants to go through them fast. Space turns, the arrows say if you knew it. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, RotateCcw } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, isMotionDisabled } from '../../components/GlassUI';
import { Aloud } from './Session';
import { many, type StudyCard } from './api';

export const Flip: React.FC<{ cards: StudyCard[]; lang: string; notify: (m: string, tone?: 'success' | 'error' | 'info') => void; onDone: () => void }> = ({ cards, lang, notify, onDone }) => {
  const [queue, setQueue] = useState(cards), [turned, setTurned] = useState(false), [away, setAway] = useState<'known' | 'not' | null>(null), [good, setGood] = useState(0);
  const card = queue[0], lock = useRef(false);
  const say = useCallback((known: boolean) => {
    if (!card || lock.current) return;
    lock.current = true;
    void nexusRpc('study_grade', { id: card.id, grade: known ? 3 : 1 }).catch((e) => notify(e instanceof Error ? e.message : String(e), 'error'));
    if (known) setGood((n) => n + 1);
    setAway(known ? 'known' : 'not');
    window.setTimeout(() => {
      setQueue((q) => (known ? q.slice(1) : [...q.slice(1, 5), q[0], ...q.slice(5)]));
      setTurned(false); setAway(null); lock.current = false;
    }, isMotionDisabled() ? 0 : 230);
  }, [card, notify]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, textarea, [role="dialog"], [role="menu"]')) return;
      if (e.key === ' ') { e.preventDefault(); setTurned((t) => !t); }
      if (turned && e.key === 'ArrowRight') say(true);
      if (turned && e.key === 'ArrowLeft') say(false);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [turned, say]);
  if (!card) return <div className="sy-end" data-testid="study-flip-end"><i className="sy-done"><Check size={44} /></i><h3>All turned over</h3><p>{many(good, 'card')} known.</p><GlassButton variant="primary" size="lg" onClick={onDone}>Done</GlassButton></div>;
  return (
    <div className="sy-session" data-testid="study-flip">
      <div className="sy-bar"><i><i style={{ transform: `scaleX(${good / Math.max(1, cards.length)})` }} /></i><span>{many(queue.length, 'card')} left</span></div>
      <div className="sy-turn" data-away={away ?? undefined} data-turned={turned || undefined}>
        <button key={card.id} type="button" data-testid="study-flip-card" aria-label={turned ? `${card.answer}. Turn back` : `${card.question}. Turn over`} onClick={() => setTurned((t) => !t)}>
          <span className="sy-face"><b>{card.question}</b></span>
          <span className="sy-face sy-behind"><b>{card.answer}</b>{card.simple && card.simple !== card.answer && <small>{card.simple}</small>}</span>
        </button>
      </div>
      <div className="sy-after">
        <div><Aloud id={`f-${card.id}-${turned}`} text={turned ? card.answer : card.question} lang={lang} notify={notify} /></div>
        {turned ? <div className="sy-two"><GlassButton size="lg" testId="study-flip-no" onClick={() => say(false)}>Not yet</GlassButton><GlassButton size="lg" variant="primary" testId="study-flip-yes" onClick={() => say(true)}>I knew it</GlassButton></div> : <GlassButton size="lg" variant="primary" testId="study-flip-turn" onClick={() => setTurned(true)}><RotateCcw size={16} /> Turn it over</GlassButton>}
      </div>
    </div>
  );
};
