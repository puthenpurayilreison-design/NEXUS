/** What there is to put on Home, shown with your own data. A tap adds it to the first free place; dragged, it goes where you let it go. */
import React, { useMemo, useState } from 'react';
import { LayoutGrid, Plus, Search } from 'lucide-react';
import type { FaceProps } from './faces/parts';
import { KINDS, TOPICS, type Kind } from './kinds';
import { Sheet } from './Sheet';

const W = 296, H = 132, no = () => undefined;
const NAMES = ['S', 'M', 'L', 'XL'];
/** The real widget, made smaller as a whole. */
const Preview: React.FC<{ kind: Kind; box: [number, number] }> = ({ kind, box }) => {
  const w = box[0] * 98 + (box[0] - 1) * 14, h = Math.max(70, box[1] * 25 - 14), by = Math.min(1, W / w, H / h), F = kind.face, I = kind.icon;
  if (!F) return <div className="hg-stage"><div className="hg-block"><I size={26} /><i /><i /><i /></div></div>;
  const props: FaceProps = { id: `show-${kind.id}`, options: {}, set: no, live: false, w: box[0], h: box[1], go: no, edit: no, notify: no };
  return (
    <div className="hg-stage" inert>
      <div className="hw-tile" data-kind={kind.id} data-size={box[0] >= 4 && box[1] >= 14 ? 'large' : box[0] < 3 ? 'small' : 'medium'} data-full={kind.full || undefined} style={{ width: w, height: h, transform: `translate(-50%, -50%) scale(${by.toFixed(3)})` }}>
        <div className="hw-card"><F {...props} /></div>
      </div>
    </div>
  );
};
const Card: React.FC<{ kind: Kind; there: boolean; onAdd: (k: string, box: [number, number]) => void; onTake: (k: string, box: [number, number], e: PointerEvent) => void }> = ({ kind, there, onAdd, onTake }) => {
  const [at, setAt] = useState(() => Math.max(0, kind.sizes.findIndex(([w, h]) => w === kind.first[0] && h === kind.first[1]))), box = kind.sizes[at] ?? kind.first, not = there && kind.own ? 'Already on this page' : kind.not?.() ?? null;
  const down = (e: React.PointerEvent) => {
    if (e.button !== 0 || not || e.pointerType === 'touch') return;
    const x = e.clientX, y = e.clientY;
    const off = () => {
      window.removeEventListener('pointermove', go);
      window.removeEventListener('pointerup', off);
    };
    const go = (m: PointerEvent) => {
      if (Math.hypot(m.clientX - x, m.clientY - y) < 7) return;
      off();
      onTake(kind.id, box, m);
    };
    window.addEventListener('pointermove', go);
    window.addEventListener('pointerup', off);
  };
  return (
    <li className="hg-card" data-not={Boolean(not) || undefined} data-testid={`widget-kind-${kind.id}`}>
      <div className="hg-show" title={not ?? 'Drag it to the page, or press Add'} onPointerDown={down}><Preview kind={kind} box={box} /></div>
      <div className="hg-say"><strong>{kind.label}</strong><small>{not ?? kind.text}</small></div>
      <footer>
        <div className="hs-pick" role="radiogroup" aria-label={`Size of ${kind.label}`}>{kind.sizes.map((s, i) => <button key={s.join()} type="button" role="radio" aria-checked={i === at} data-testid={`widget-size-${i}`} onClick={() => setAt(i)}>{kind.sizes.length === 2 ? ['S', 'L'][i] : NAMES[i]}</button>)}</div>
        <button type="button" className="hx-pill" data-main disabled={Boolean(not)} onClick={() => onAdd(kind.id, box)} data-testid="widget-add-confirm"><Plus size={15} /> Add</button>
      </footer>
    </li>
  );
};

export const Gallery: React.FC<{ on: string[]; onAdd: (k: string, box: [number, number]) => void; onTake: (k: string, box: [number, number], e: PointerEvent) => void; onClose: () => void }> = ({ on, onAdd, onTake, onClose }) => {
  const [topic, setTopic] = useState(0), [find, setFind] = useState(''), q = find.trim().toLowerCase();
  const shown = useMemo(() => KINDS.filter((k) => (q ? `${k.label} ${k.text}`.toLowerCase().includes(q) : k.topic === topic)), [topic, q]);
  return (
    <Sheet title="Widgets" icon={LayoutGrid} onClose={onClose} testId="widget-gallery">
      <label className="nx-field hg-find"><Search size={15} /><input value={find} onChange={(e) => setFind(e.target.value)} placeholder="Find a widget" aria-label="Find a widget" data-testid="widget-find" /></label>
      {!q && <div className="hs-pick hg-topics" role="tablist" aria-label="Kinds of widgets">{TOPICS.map((t, i) => <button key={t} type="button" role="tab" aria-selected={i === topic} data-testid={`widget-topic-${i}`} onClick={() => setTopic(i)}>{t}</button>)}</div>}
      <ul className="hg-list" key={q ? 'q' : topic}>{shown.map((k) => <Card key={k.id} kind={k} there={on.includes(k.id)} onAdd={onAdd} onTake={onTake} />)}</ul>
      {!shown.length && <p className="hs-none">Nothing is called “{find.trim()}”.</p>}
    </Sheet>
  );
};
