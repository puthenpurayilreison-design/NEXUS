/** Study: where questions come from: your notes, files, photos, or only the name of a subject. */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileText, Paperclip, X } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton, GlassModal, SegmentedGlassBar } from '../../components/GlassUI';
import { Row } from '../../components/Rows';
import { ProgressRing } from '../../components/motionKit';
import { said } from '../files/JobList';
import { PICTURES } from '../../utils/upright';
import { many, type StudySet } from './api';
import { takeFile, type Source } from './take';
import { LANG } from '../../utils/lang';

export interface Start { text?: string; title?: string; files?: File[] }
type Many = 'few' | 'normal' | 'many';

export const NewSet: React.FC<{ start: Start | null; subjects: string[]; model: string | null; onClose: () => void; onMade: (s: StudySet) => void }> = ({ start, subjects, model, onClose, onMade }) => {
  const [from, setFrom] = useState<'notes' | 'topic'>('notes');
  const [title, setTitle] = useState(''), [subject, setSubject] = useState(''), [text, setText] = useState(''), [topic, setTopic] = useState(''), [exam, setExam] = useState('');
  const [much, setMuch] = useState<Many>('normal');
  const [files, setFiles] = useState<Source[]>([]), [over, setOver] = useState(false), [busy, setBusy] = useState(false), [bad, setBad] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null), nth = useRef(0), off = useRef(new AbortController());

  const add = useCallback((list: File[]) => {
    for (const f of list.slice(0, 20)) {
      const id = ++nth.current;
      const mine = (p: Partial<Source>) => setFiles((l) => l.map((x) => (x.id === id ? { ...x, ...p } : x)));
      setFiles((l) => [...l, { id, name: f.name, state: 'reading', share: 0, text: '', words: 0, cards: [], said: null }]);
      setTitle((t) => t || f.name.replace(/\.[^.]{1,5}$/, '').replace(/[_-]+/g, ' ').trim());
      void takeFile(f, (share, word) => mine({ share, said: word ?? null }), off.current.signal)
        .then((r) => mine({ ...r, state: 'ready', share: null }))
        .catch((e) => { if (!(e instanceof DOMException && e.name === 'AbortError')) mine({ state: 'bad', share: null, said: said(e, 'This file could not be read.') }); });
    }
  }, []);
  useEffect(() => {
    if (!start) return undefined;
    off.current = new AbortController();
    setFrom('notes'); setTitle(start.title ?? ''); setSubject(''); setText(start.text ?? ''); setTopic(''); setExam(''); setMuch('normal'); setFiles([]); setBad(null); setBusy(false);
    if (start.files?.length) add(start.files);
    const mine = off.current;
    return () => { mine.abort(); void import('../../utils/ocr').then((m) => m.closeOcr()).catch(() => undefined); };
  }, [start, add]);

  const cards = files.flatMap((f) => f.cards), reading = files.some((f) => f.state === 'reading');
  const words = text.split(/\s+/).filter(Boolean).length + files.reduce((n, f) => n + f.words, 0);
  const can = !reading && !busy && (from === 'topic' ? topic.trim().length >= 3 : words >= 8 || cards.length > 0);
  const make = async () => {
    setBusy(true); setBad(null);
    try {
      const body = [text.trim(), ...files.filter((f) => f.text).map((f) => f.text)].filter(Boolean).join('\n\n');
      onMade(await nexusRpc<StudySet>('study_make', { title: title.trim(), subject: subject.trim(), exam: exam || null, many: much, ...(from === 'topic' ? { topic: topic.trim() } : { text: body, cards: body ? [] : cards }) }));
    } catch (e) { setBad(said(e, 'It did not work.')); setBusy(false); }
  };
  return (
    <GlassModal open={start !== null} title="New questions" onClose={onClose} maxWidth="max-w-2xl" testId="study-new">
      <div className="sy-new" data-over={over || undefined} onDragOver={(e) => { e.preventDefault(); e.stopPropagation(); setOver(true); }} onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver(false); }} onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); setFrom('notes'); add(Array.from(e.dataTransfer.files)); }}>
        <SegmentedGlassBar<'notes' | 'topic'> ariaLabel="Where they come from" size="sm" value={from} onChange={setFrom} options={[{ id: 'notes', label: 'My notes' }, { id: 'topic', label: 'Only a subject' }]} />
        {from === 'notes' ? (
          <div className="sy-notes">
            <textarea data-testid="study-text" aria-label="Your notes" placeholder="Paste your notes here, or drop a PDF, a Word file or photos of the pages" value={text} onChange={(e) => setText(e.target.value)} onPaste={(e) => { const f = Array.from(e.clipboardData.files); if (f.length) { e.preventDefault(); add(f); } }} />
            {files.length > 0 && (
              <ul data-testid="study-files">
                {files.map((f) => (
                  <li key={f.id} data-state={f.state}>
                    {f.state === 'reading' ? <ProgressRing size={22} stroke={2.6} value={f.share === null ? null : f.share * 100} label={`Reading ${f.name}`} /> : <FileText size={18} />}
                    <span><strong>{f.name}</strong><small>{f.state === 'reading' ? `Reading${f.said ? ` ${f.said}` : ''}` : f.state === 'bad' ? f.said : f.cards.length ? `${many(f.cards.length, 'question')} ready to use` : `${f.words.toLocaleString(LANG)} words${f.said ? `. ${f.said}` : ''}`}</small></span>
                    <button type="button" className="nx-icon-btn" aria-label={`Remove ${f.name}`} onClick={() => setFiles((l) => l.filter((x) => x.id !== f.id))}><X size={15} /></button>
                  </li>
                ))}
              </ul>
            )}
            <button type="button" className="rw-btn" data-testid="study-add-file" onClick={() => input.current?.click()}><Paperclip size={14} /> Add files or photos</button>
            <input ref={input} type="file" multiple hidden accept={`.pdf,.docx,.pptx,.odt,.epub,.rtf,.txt,.md,.csv,.tsv,.html,${PICTURES}`} data-testid="study-file-input" onChange={(e) => { add(Array.from(e.target.files ?? [])); e.target.value = ''; }} />
          </div>
        ) : (
          <div className="sy-notes">
            <input className="rw-input" data-testid="study-topic" aria-label="The subject" placeholder="For example: Incoterms, first year of Logistics" value={topic} onChange={(e) => setTopic(e.target.value)} />
            <p className="sy-small">Without notes the AI uses what it knows. Check the answers in your book.</p>
          </div>
        )}
        <div className="sy-fields">
          <Row title="Name"><input className="rw-input" data-testid="study-title" aria-label="Name" placeholder="From the first line" maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} /></Row>
          <Row title="School subject"><input className="rw-input" data-testid="study-subject" aria-label="School subject" list="study-subjects" placeholder="Logistics" maxLength={60} value={subject} onChange={(e) => setSubject(e.target.value)} /><datalist id="study-subjects">{subjects.map((s) => <option key={s} value={s} />)}</datalist></Row>
          <Row title="Test on" note="The questions are spread over the days before it."><input className="rw-input" type="date" data-testid="study-exam" aria-label="Day of the test" value={exam} onChange={(e) => setExam(e.target.value)} /></Row>
          {(from === 'topic' || words > 0 || !cards.length) && <Row title="Questions"><SegmentedGlassBar<Many> ariaLabel="How many questions" size="sm" value={much} onChange={setMuch} options={[{ id: 'few', label: 'Few' }, { id: 'normal', label: 'Normal' }, { id: 'many', label: 'Many' }]} /></Row>}
        </div>
        {bad && <p className="sy-bad" role="alert">{bad}</p>}
        <footer>
          <small>{cards.length && !words ? 'These questions are used as they are.' : model ? `Made by ${model}, only from what your notes say.`.replace(', only from what your notes say.', from === 'topic' ? '.' : ', only from what your notes say.') : from === 'topic' ? 'This needs an AI: Ollama, or one of your services in My AIs.' : 'No AI is connected: NEXUS makes simple questions from definitions, lists and dates.'}</small>
          <GlassButton variant="primary" size="lg" testId="study-make" disabled={!can} loading={busy} onClick={() => void make()}>{cards.length && !words ? 'Add them' : 'Make the questions'}</GlassButton>
        </footer>
      </div>
    </GlassModal>
  );
};
