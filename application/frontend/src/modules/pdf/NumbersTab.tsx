/** PDF Studio, Numbers: the number of the page, and a line of words such as your name and class, on every page. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { Pick, Row, Stepper } from '../../components/Rows';
import { AddMore, DropCard } from '../files/DropCard';
import { said } from '../files/JobList';
import { isPdf, openPdf, pagesSaid, ratioOf, stemOf, type PdfDoc } from './doc';
import { Paper } from './PageGrid';
import { ResultBar, type Made } from './ResultBar';
import { InkScene } from './InkScene';
import type { TabProps } from './types';
import { LANG } from '../../utils/lang';
import '../../styles/pdf-write.css';

type Spot = 'tl' | 'tc' | 'tr' | 'bl' | 'bc' | 'br';
const SPOTS: { id: Spot; label: string }[] = [{ id: 'tl', label: 'Top left' }, { id: 'tc', label: 'Top middle' }, { id: 'tr', label: 'Top right' }, { id: 'bl', label: 'Bottom left' }, { id: 'bc', label: 'Bottom middle' }, { id: 'br', label: 'Bottom right' }];
type Style = 'plain' | 'of' | 'word' | 'dash' | 'roman';
const roman = (n: number): string => { let o = ''; for (const [v, s] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']] as [number, string][]) while (n >= v) { o += s; n -= v; } return o; };
const WORD = LANG.startsWith('it') ? ['Pagina', 'di'] : ['Page', 'of'];
export const numberText = (style: Style, n: number, of: number): string => (style === 'plain' ? `${n}` : style === 'of' ? `${n} / ${of}` : style === 'word' ? `${WORD[0]} ${n} ${WORD[1]} ${of}` : style === 'dash' ? `– ${n} –` : roman(n));
const INKS = [{ hex: '#101828', name: 'Black' }, { hex: '#667085', name: 'Grey' }, { hex: '#1d4ed8', name: 'Blue' }];

/** Where a line stands on a page of this size: the engine and the preview use the same. */
const spotOn = (s: Spot, w: number, h: number, size: number) => ({ x: s[1] === 'l' ? 34 : s[1] === 'c' ? w / 2 : w - 34, y: s[0] === 't' ? 24 + size * 0.72 : h - 24, align: s[1] === 'l' ? 0 : s[1] === 'c' ? 0.5 : 1 });

const Spots: React.FC<{ value: Spot | null; taken: Spot | null; onChange: (s: Spot) => void; label: string; test: string }> = ({ value, taken, onChange, label, test }) => (
  <div className="pn-spots" role="radiogroup" aria-label={label}>{SPOTS.map((s) => <button key={s.id} type="button" role="radio" aria-checked={value === s.id} aria-label={s.label} title={s.label} disabled={taken === s.id} data-testid={`${test}-${s.id}`} data-spot={s.id} onClick={() => onChange(s.id)}><i /></button>)}</div>
);

export const NumbersTab: React.FC<TabProps> = ({ active, incoming, over, look, onMade, notify }) => {
  const [doc, setDoc] = useState<PdfDoc | null>(null), [reading, setReading] = useState(''), [n, setN] = useState(1);
  const [numbers, setNumbers] = useState(true), [style, setStyle] = useState<Style>('plain'), [spot, setSpot] = useState<Spot>('bc'), [first, setFirst] = useState(1), [skip, setSkip] = useState(0);
  const [words, setWords] = useState(''), [wordsAt, setWordsAt] = useState<Spot>('tl'), [size, setSize] = useState(10), [ink, setInk] = useState(INKS[0].hex);
  const [busy, setBusy] = useState(false), [made, setMade] = useState<Made | null>(null), open = useRef<PdfDoc | null>(null);
  open.current = doc;
  useEffect(() => () => open.current?.art.close(), []);
  const take = useCallback((files: File[]) => {
    const file = files.find(isPdf);
    if (!file) { if (files.length) notify('Only a PDF file fits here.', 'error'); return; }
    setReading(file.name);
    openPdf(file).then((d) => { open.current?.art.close(); setDoc(d); setN(1); setSkip(0); setMade(null); }).catch((e: unknown) => notify(said(e, 'This PDF could not be read.'), 'error')).finally(() => setReading(''));
  }, [notify]);
  useEffect(() => { if (incoming) take(incoming.files); }, [incoming, take]);
  useEffect(() => setMade(null), [numbers, style, spot, first, skip, words, wordsAt, size, ink]);

  const total = doc?.info.page_count ?? 0, last = first + total - skip - 1;
  /** What stands on page `p`. */
  const linesOf = useCallback((p: number): { text: string; x: number; y: number; align: number }[] => {
    const info = doc?.info.pages[p - 1];
    if (!info) return [];
    const side = info.rotation_deg % 180 !== 0, w = side ? info.height_pt : info.width_pt, h = side ? info.width_pt : info.height_pt, out = [];
    const line = words.trim().replace(/\{(file|date|page)\}/g, (_, t: string) => (t === 'file' ? stemOf(doc!.name) : t === 'date' ? new Date().toLocaleDateString(LANG) : String(p)));
    if (line) out.push({ text: line, ...spotOn(wordsAt, w, h, size) });
    if (numbers && p > skip) out.push({ text: numberText(style, first + p - skip - 1, last), ...spotOn(spot, w, h, size) });
    return out;
  }, [doc, words, wordsAt, numbers, style, spot, first, skip, size, last]);
  const here = useMemo(() => linesOf(n), [linesOf, n]);

  if (!doc) {
    return (
      <DropCard
        scene={<InkScene kind="number" active={active && over === null} />}
        title={reading ? `Reading ${reading}` : 'Drop a PDF to number its pages'}
        text="The number at the edge you like, from the page you like, and a line of your own: name, class, date."
        over={over !== null}
        onFiles={(l) => take(l.map((i) => i.file))}
        testId="pdf-numbers-dropzone"
        inputTestId="pdf-numbers-file-input"
        accept=".pdf,application/pdf"
        button="Choose a PDF"
      />
    );
  }
  const info = doc.info.pages[n - 1], side = info.rotation_deg % 180 !== 0, pw = side ? info.height_pt : info.width_pt, ph = side ? info.width_pt : info.height_pt, ratio = ratioOf(doc, n);
  const run = async () => {
    setBusy(true);
    try {
      const items = doc.info.pages.flatMap((p) => linesOf(p.page_number).map((l) => ({ kind: 'text', page: p.page_number, x: l.x, y: l.y, align: l.align, size, lead: size, lines: [l.text], colour: ink })));
      const r = await nexusRpc<{ filename: string; output_path: string; output_bytes: number; summary: string; note: string | null }>('pdf_write', { source_path: doc.path, display_name: doc.name, items, word: numbers ? 'numbered' : 'with a line' });
      setMade({ path: r.output_path, name: r.filename, size: r.output_bytes, note: r.summary });
      if (r.note) notify(r.note, 'info');
      onMade();
    } catch (e) { notify(said(e, 'It did not work.'), 'error'); }
    setBusy(false);
  };
  return (
    <div className="pd-work pd-work-mark">
      <section className="nx-card pd-main" data-over={over !== null}>
        <div className="fw-bench-head">
          <h3>{pagesSaid(total)}<small title={doc.name}>{reading ? `Reading ${reading}` : doc.name}</small></h3>
          <AddMore onFiles={(l) => take(l.map((i) => i.file))} testId="pdf-numbers-file-input" accept=".pdf,application/pdf" label="Another PDF" multiple={false} />
        </div>
        <div className="pd-stage" style={{ aspectRatio: String(Math.max(0.95, ratio)) }}>
          <Paper key={`${doc.id}-${n}`} doc={doc} n={n} side={1000}>
            <svg className="pd-marks" data-paper viewBox={`0 0 ${pw} ${ph}`} aria-hidden="true" data-testid="numbers-preview">
              {here.map((l, i) => <text key={i} x={l.x} y={l.y} fontSize={size} fontFamily="Arial, 'Liberation Sans', Helvetica, sans-serif" textAnchor={l.align === 0 ? 'start' : l.align === 1 ? 'end' : 'middle'} fill={ink}>{l.text}</text>)}
            </svg>
          </Paper>
        </div>
        {total > 1 && <div className="pd-turner"><button type="button" className="nx-icon-btn" aria-label="Page before" disabled={n === 1} onClick={() => setN(n - 1)}><ChevronLeft className="w-4 h-4" /></button><span>Page {n} of {total}{numbers && n <= skip ? ', no number here' : ''}</span><button type="button" className="nx-icon-btn" aria-label="Next page" disabled={n === total} onClick={() => setN(n + 1)}><ChevronRight className="w-4 h-4" /></button></div>}
      </section>
      <aside className="nx-card pd-side">
        <div className="pn-rows">
          <Row title="Number">
            <Pick testId="numbers-style" aria-label="How the number looks" value={numbers ? style : 'none'} onChange={(e) => { const v = e.target.value; setNumbers(v !== 'none'); if (v !== 'none') setStyle(v as Style); }}>
              {(['plain', 'of', 'word', 'dash', 'roman'] as Style[]).map((s) => <option key={s} value={s}>{numberText(s, 3, 12)}</option>)}
              <option value="none">None</option>
            </Pick>
          </Row>
        </div>
        {numbers && (
          <>
            <Spots label="Where the number stands" value={spot} taken={words.trim() ? wordsAt : null} onChange={setSpot} test="number-spot" />
            <div className="pn-rows">
              <Row title="Begins on page"><Stepper label="Begins on page" testId="numbers-skip" min={1} max={total} value={skip + 1} onChange={(v) => setSkip(v - 1)} /></Row>
              <Row title="With number"><Stepper label="With number" testId="numbers-first" min={1} max={9999} value={first} onChange={setFirst} /></Row>
            </div>
          </>
        )}
        <div className="pd-field">
          <span>Words</span>
          <input type="text" data-testid="numbers-words" aria-label="Words on every page" placeholder="Name, class, {date}" maxLength={160} value={words} onChange={(e) => setWords(e.target.value)} />
          <small>{'{date}'} is today, {'{file}'} the name of the file.</small>
        </div>
        {words.trim() && <Spots label="Where the words stand" value={wordsAt} taken={numbers ? spot : null} onChange={setWordsAt} test="words-spot" />}
        <div className="pn-rows">
          <Row title="Size"><Stepper label="Size" testId="numbers-size" min={6} max={36} value={size} onChange={setSize} /></Row>
          <Row title="Colour"><span className="pw-inks" role="radiogroup" aria-label="Colour">{INKS.map((c) => <button key={c.hex} type="button" role="radio" aria-checked={ink === c.hex} aria-label={c.name} title={c.name} style={{ background: c.hex }} onClick={() => setInk(c.hex)} />)}</span></Row>
        </div>
        {made ? <ResultBar made={made} look={look} notify={notify} testId="numbers-result" openTestId="numbers-result-open" /> : <GlassButton variant="primary" testId="numbers-run" loading={busy} disabled={busy || (!numbers && !words.trim())} onClick={() => void run()}>Put them on the pages</GlassButton>}
      </aside>
    </div>
  );
};
