/** NEXUS AI › Study: your sets of questions, what waits today, and the days before a test. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { CalendarDays, ChevronDown, ChevronLeft, FileDown, Flame, Layers, ListChecks, Pencil, Play, Plus, RotateCcw, Shuffle, Square, Table, Trash2, TriangleAlert } from 'lucide-react';
import { nexusRpc, revealOutputFile } from '../../api/client';
import { ActionMenu } from '../../components/ActionMenu';
import { ConfirmDialog, GlassButton, GlassModal, isMotionDisabled } from '../../components/GlassUI';
import { ProgressRing } from '../../components/motionKit';
import { Row } from '../../components/Rows';
import { Busy } from '../../components/sea';
import { pokeActivity } from '../../state/activity';
import { SPRING } from '../../utils/motion';
import { said } from '../files/JobList';
import { daysTo, inDays, listSets, many, openSet, tintsOf, type StudyCard, type StudySet, type Today } from './api';
import { Flip } from './Flip';
import { Gauge } from './Gauge';
import { NewSet, type Start } from './NewSet';
import { Session } from './Session';
import { poll } from '../../utils/poll';
import { LANG } from '../../utils/lang';

type At = { at: 'shelf' } | { at: 'set'; id: string } | { at: 'ask' | 'flip'; id: string | null; title: string; lang: string; cards: StudyCard[] };
const pct = (n: number) => `${Math.round(n * 100)}%`;

export const Study: React.FC<{ head: (title: React.ReactNode, right?: React.ReactNode) => React.ReactNode; model: string | null; start: Start | null; onStarted: () => void; notify: (m: string, tone?: 'success' | 'error' | 'info') => void; onChat: (text: string) => void }> = ({ head, model, start, onStarted, notify, onChat }) => {
  const [sets, setSets] = useState<StudySet[] | null>(null), [today, setToday] = useState<Today | null>(null);
  const [where, setWhere] = useState<At>({ at: 'shelf' });
  const [open, setOpen] = useState<Awaited<ReturnType<typeof openSet>> | null>(null);
  const [fresh, setFresh] = useState<Start | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; question: string; answer: string; simple: string } | null>(null), [name, setName] = useState<{ title: string; subject: string; exam: string } | null>(null), [gone, setGone] = useState<StudySet | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const still = isMotionDisabled(), fail = useCallback((e: unknown) => notify(said(e, 'It did not work.'), 'error'), [notify]);
  const id = where.at === 'set' ? where.id : null;

  const load = useCallback(async () => { const r = await listSets(); setSets(r.sets); setToday(r.today); }, []);
  /** The one that is open now: an answer about another one that comes late is not shown under its name. */
  const wanted = useRef(id);
  wanted.current = id;
  const loadSet = useCallback(async (which: string) => { const s = await openSet(which); if (wanted.current === which) setOpen(s); }, []);
  useEffect(() => { void load().catch(fail); }, [load, fail, where.at]);
  useEffect(() => { if (id) void loadSet(id).catch((e) => { fail(e); setWhere({ at: 'shelf' }); }); else setOpen(null); }, [id, loadSet, fail]);
  // While questions are being made the page follows them.
  const making = sets?.some((s) => s.state === 'making') || open?.set.state === 'making';
  useEffect(() => {
    if (!making) return undefined;
    return poll(900, () => Promise.all([load(), id ? loadSet(id) : undefined]), () => undefined);
  }, [making, load, loadSet, id]);
  useEffect(() => { if (start) { setFresh(start); onStarted(); } }, [start, onStarted]);

  const ask = async (set: StudySet | null, kind: 'today' | 'all' | 'hard', how: 'ask' | 'flip' = 'ask') => {
    try {
      const cards = await nexusRpc<StudyCard[]>('study_session', { id: set?.id ?? null, kind });
      if (!cards.length) { notify(kind === 'hard' ? 'Nothing difficult here yet.' : 'Nothing waits today. You can still go over all of them.', 'info'); return; }
      setWhere({ at: how, id: set?.id ?? null, title: set?.title ?? 'Everything for today', lang: set?.lang ?? '', cards });
    } catch (e) { fail(e); }
  };
  const save = (set: StudySet, format: 'pdf' | 'docx' | 'csv') => void nexusRpc<{ path: string; note: string | null }>('study_save', { id: set.id, format }).then((r) => { notify(r.note ?? 'Saved in Downloads › NEXUS Study.', 'success'); void revealOutputFile(r.path); }).catch(fail);
  const tintOf = useMemo(() => tintsOf(sets ?? []), [sets]);
  const subjects = useMemo(() => [...new Set((sets ?? []).map((s) => s.subject).filter(Boolean))], [sets]);
  const back = (title: string, to: At = { at: 'shelf' }) => <button type="button" className="sy-back" data-testid="study-back" onClick={() => setWhere(to)}><ChevronLeft size={18} /> {title}</button>;
  const exam = (s: StudySet) => s.exam && daysTo(s.exam) >= 0 ? `Test ${inDays(daysTo(s.exam))}` : null;

  let body: React.ReactNode, title: React.ReactNode = <h2>Study</h2>, right: React.ReactNode = null;
  if (where.at === 'ask' || where.at === 'flip') {
    const to: At = where.id ? { at: 'set', id: where.id } : { at: 'shelf' };
    title = back(where.title, to);
    const set = sets?.find((s) => s.id === where.id);
    body = where.at === 'ask'
      ? <Session cards={where.cards} title={set?.subject || where.title} lang={where.lang || 'it'} notify={notify} onDone={() => setWhere(to)} onChat={onChat} />
      : <Flip cards={where.cards} lang={where.lang || 'it'} notify={notify} onDone={() => setWhere(to)} />;
  } else if (where.at === 'set' && open) {
    const s = open.set, test = exam(s), top = Math.max(1, ...open.ahead);
    title = back('Study');
    right = (
      <ActionMenu
        label={`More for ${s.title}`}
        testId="study-set-more"
        actions={[
          { id: 'name', label: 'Name and day of the test', icon: Pencil, run: () => setName({ title: s.title, subject: s.subject, exam: s.exam ?? '' }) },
          { id: 'pdf', label: 'Save as PDF', icon: FileDown, run: () => save(s, 'pdf') },
          { id: 'docx', label: 'Save as Word', icon: FileDown, run: () => save(s, 'docx') },
          { id: 'csv', label: 'Save as a table for Anki or Quizlet', icon: Table, run: () => save(s, 'csv') },
          { id: 'drop', label: 'Delete', icon: Trash2, danger: true, apart: true, run: () => setGone(s) },
        ]}
      />
    );
    body = (
      <div className="sy-flow" data-testid="study-set" style={{ '--tint': tintOf(s) } as React.CSSProperties}>
        <header className="sy-head">
          <div><small>{[s.subject, test].filter(Boolean).join(' · ') || many(s.cards, 'question')}</small><h3>{s.title}</h3></div>
          {s.cards > 0 && (
            <div className="sy-go">
              <GlassButton variant="primary" size="lg" testId="study-ask" onClick={() => void ask(s, s.due + s.fresh > 0 ? 'today' : 'all')}><Play size={16} fill="currentColor" /> Ask me</GlassButton>
              <ActionMenu label="Other ways to go over them" testId="study-ways" className="sy-ways" icon={<ChevronDown size={18} />} actions={[
                { id: 'all', label: 'All of them, mixed', icon: Shuffle, run: () => void ask(s, 'all') },
                { id: 'hard', label: 'Only the difficult ones', icon: ListChecks, run: () => void ask(s, 'hard') },
                { id: 'flip', label: 'As cards to turn over', icon: Layers, run: () => void ask(s, 'all', 'flip') },
              ]} />
            </div>
          )}
        </header>
        {s.state === 'making' && (
          <div className="sy-making" data-testid="study-making">
            <ProgressRing size={42} stroke={4} value={s.parts > 1 ? (s.part / s.parts) * 100 : null} label="Making the questions" />
            <p><strong>Making the questions</strong><small>{s.parts > 1 ? `Part ${Math.min(s.parts, s.part + 1)} of ${s.parts}, ` : ''}{many(s.cards, 'question')} so far. You can leave this page.</small></p>
            <button type="button" className="rw-btn" data-testid="study-stop" onClick={() => void nexusRpc('study_stop', { id: s.id }).then(pokeActivity).catch(fail)}><Square size={12} fill="currentColor" /> Stop</button>
          </div>
        )}
        {s.state === 'stopped' && (
          <div className="md-notice" data-testid="study-stopped"><TriangleAlert size={16} /><span>{s.said ?? 'Stopped before the end.'}</span><button type="button" className="rw-btn" data-testid="study-more" onClick={() => void nexusRpc('study_more', { id: s.id }).then(() => { pokeActivity(); return loadSet(s.id); }).catch(fail)}><RotateCcw size={14} /> Go on</button></div>
        )}
        {s.state === 'ready' && s.said && <p className="sy-small" data-testid="study-said">{s.said}</p>}
        {s.cards > 0 && (
          <section className="sy-facts">
            <div><Gauge size={64} stroke={7} share={s.known} label={`About ${pct(s.known)} known today`}><b>{pct(s.known)}</b></Gauge><p><strong>Known today</strong><small>About. It fades with the days, and every answer brings it back.</small></p></div>
            <div className="sy-week" role="img" aria-label={`Coming back: ${open.ahead.map((n, d) => `${inDays(d)} ${n}`).join(', ')}`}>
              {open.ahead.map((n, d) => <span key={d}><i style={{ transform: `scaleY(${n / top})` }} data-none={n === 0 || undefined} /><b>{n || ''}</b><small>{d === 0 ? 'Today' : new Date(Date.now() + d * 86_400_000).toLocaleDateString(LANG, { weekday: 'short' })}</small></span>)}
            </div>
          </section>
        )}
        <section className="sy-list">
          <header><h4>{many(open.cards.length, 'question')}</h4><button type="button" className="rw-btn" data-testid="study-add" onClick={() => setEdit({ id: null, question: '', answer: '', simple: '' })}><Plus size={14} /> Add one</button></header>
          <ul>
            {open.cards.map((c) => (
              <li key={c.id} data-open={shown === c.id || undefined} data-testid="study-row">
                <button type="button" aria-expanded={shown === c.id} onClick={() => setShown((x) => (x === c.id ? null : c.id))}>
                  <i data-know={c.times === 0 ? 'new' : c.known >= 0.85 ? 'good' : c.known >= 0.5 ? 'half' : 'low'} title={c.times === 0 ? 'Never asked' : `About ${pct(c.known)} today`} />
                  <span>{c.question}</span>
                  <small>{c.times === 0 ? 'New' : c.due ? (daysTo(c.due) <= 0 ? 'Today' : daysTo(c.due) === 1 ? 'Tomorrow' : `${daysTo(c.due)} days`) : ''}</small>
                  <ChevronDown size={16} />
                </button>
                {shown === c.id && (
                  <div>
                    <p>{c.answer}</p>
                    {c.simple && c.simple !== c.quote && <p className="sy-soft">{c.simple}</p>}
                    {c.quote && c.kind !== 'own' && <blockquote>{c.quote}</blockquote>}
                    <footer>
                      <button type="button" className="rw-btn" data-testid="study-edit" onClick={() => setEdit({ id: c.id, question: c.question, answer: c.answer, simple: c.simple })}><Pencil size={13} /> Change</button>
                      <button type="button" className="rw-btn" data-testid="study-drop-card" onClick={() => void nexusRpc('study_card_drop', { id: c.id }).then(() => loadSet(s.id)).catch(fail)}><Trash2 size={13} /> Delete</button>
                    </footer>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      </div>
    );
  } else {
    right = <button type="button" className="nx-icon-btn" aria-label="New questions" title="New questions" data-testid="study-new-btn" onClick={() => setFresh({})}><Plus size={18} /></button>;
    const wait = (sets ?? []).reduce((n, s) => n + s.due, 0), brandNew = (sets ?? []).some((s) => s.fresh > 0);
    body = sets === null ? <p className="vt-none"><Busy size={18} /></p> : sets.length === 0 ? (
      <div className="sy-first" data-testid="study-empty">
        <div className="sy-stack" aria-hidden="true"><i /><i /><i><b>?</b></i></div>
        <h3>Your notes, asked one question at a time</h3>
        <p>Paste them, or drop a PDF or a photo of the page. If you do not know an answer it is explained in simple words, and the question comes back on the day you would begin to forget it.</p>
        <GlassButton variant="primary" size="lg" testId="study-first" onClick={() => setFresh({})}><Plus size={17} /> Make questions</GlassButton>
      </div>
    ) : (
      <div className="sy-flow">
        <section className="sy-today" data-testid="study-today">
          <div><small>Today</small><h3>{wait ? `${many(wait, 'question')} to go over` : brandNew ? 'New questions are waiting' : 'Nothing waits today'}</h3>{today && (today.answered > 0 || today.days > 1) && <p>{today.answered > 0 && `${many(today.answered, 'question')} answered. `}{today.days > 1 && <span><Flame size={14} /> {today.days} days in a row</span>}</p>}</div>
          {(wait > 0 || brandNew) && <GlassButton variant="primary" size="lg" testId="study-begin" onClick={() => void ask(null, 'today')}><Play size={16} fill="currentColor" /> Begin</GlassButton>}
        </section>
        <ul className="sy-shelf" data-testid="study-shelf">
          <AnimatePresence initial={false}>
            {sets.map((s) => {
              const test = exam(s);
              return (
                <motion.li key={s.id} layout={still ? false : 'position'} initial={still ? false : { opacity: 0, scale: 0.9 }} animate={{ opacity: 1, scale: 1 }} exit={still ? undefined : { opacity: 0, scale: 0.9, transition: { duration: 0.14 } }} transition={still ? { duration: 0 } : { type: 'spring', ...SPRING.quick }} style={{ '--tint': tintOf(s) } as React.CSSProperties}>
                  <button type="button" data-testid="study-open" onClick={() => setWhere({ at: 'set', id: s.id })}>
                    <span><small>{s.subject || (s.state === 'making' ? 'Making the questions' : many(s.cards, 'question'))}</small>{s.state === 'making' ? <ProgressRing size={34} stroke={4} color="var(--tint)" value={s.parts > 1 ? (s.part / s.parts) * 100 : null} label="Making the questions" /> : <Gauge size={34} stroke={4.5} share={s.known} label={`About ${pct(s.known)} known`} />}</span>
                    <strong>{s.title}</strong>
                    <em>{[s.due > 0 && `${s.due} today`, s.fresh > 0 && `${s.fresh} new`, test].filter(Boolean).join(' · ') || (s.cards ? 'Nothing waits' : 'Empty')}{test && <CalendarDays size={13} />}</em>
                  </button>
                </motion.li>
              );
            })}
          </AnimatePresence>
          <li className="sy-plus"><button type="button" onClick={() => setFresh({})}><Plus size={22} /> New questions</button></li>
        </ul>
      </div>
    );
  }

  return (
    <>
      {head(title, right)}
      <div className="sy-view" key={where.at === 'set' ? where.id : where.at}>{body}</div>
      <NewSet start={fresh} subjects={subjects} model={model} onClose={() => setFresh(null)} onMade={(s) => { setFresh(null); pokeActivity(); setWhere({ at: 'set', id: s.id }); }} />
      <GlassModal open={edit !== null} title={edit?.id ? 'Change the question' : 'A question of yours'} onClose={() => setEdit(null)} testId="study-card-form">
        {edit && (
          <form className="sy-form" onSubmit={(e) => { e.preventDefault(); void nexusRpc('study_card', { ...(edit.id ? { id: edit.id } : { set_id: id }), question: edit.question, answer: edit.answer, simple: edit.simple }).then(() => { setEdit(null); if (id) void loadSet(id); }).catch(fail); }}>
            <label>Question<textarea className="rw-input" rows={2} autoFocus data-testid="study-card-question" value={edit.question} onChange={(e) => setEdit({ ...edit, question: e.target.value })} /></label>
            <label>Answer<textarea className="rw-input" rows={2} data-testid="study-card-answer" value={edit.answer} onChange={(e) => setEdit({ ...edit, answer: e.target.value })} /></label>
            <label>In simple words, if you like<textarea className="rw-input" rows={2} value={edit.simple} onChange={(e) => setEdit({ ...edit, simple: e.target.value })} /></label>
            <GlassButton variant="primary" type="submit" testId="study-card-save" disabled={!edit.question.trim() || !edit.answer.trim()}>Save</GlassButton>
          </form>
        )}
      </GlassModal>
      <GlassModal open={name !== null} title="Name and day of the test" onClose={() => setName(null)} testId="study-name-form">
        {name && id && (
          <form className="sy-form" onSubmit={(e) => { e.preventDefault(); void nexusRpc('study_set', { id, title: name.title, subject: name.subject, exam: name.exam || null }).then(() => { setName(null); void loadSet(id); void load(); }).catch(fail); }}>
            <Row title="Name"><input className="rw-input" data-testid="study-name" aria-label="Name" value={name.title} onChange={(e) => setName({ ...name, title: e.target.value })} /></Row>
            <Row title="School subject"><input className="rw-input" aria-label="School subject" list="study-subjects-2" value={name.subject} onChange={(e) => setName({ ...name, subject: e.target.value })} /><datalist id="study-subjects-2">{subjects.map((s) => <option key={s} value={s} />)}</datalist></Row>
            <Row title="Test on"><input className="rw-input" type="date" data-testid="study-name-exam" aria-label="Day of the test" value={name.exam} onChange={(e) => setName({ ...name, exam: e.target.value })} /></Row>
            <GlassButton variant="primary" type="submit" testId="study-name-save" disabled={!name.title.trim()}>Save</GlassButton>
          </form>
        )}
      </GlassModal>
      <ConfirmDialog open={gone !== null} title={`Delete “${gone?.title ?? ''}”?`} message="The questions and what you already know of them go away for good." confirmLabel="Delete" danger onCancel={() => setGone(null)} onConfirm={() => { const s = gone; setGone(null); if (s) void nexusRpc('study_drop', { id: s.id }).then(() => { setWhere({ at: 'shelf' }); return load(); }).catch(fail); }} />
    </>
  );
};
