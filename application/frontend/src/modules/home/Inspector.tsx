/** One widget, up close: its size, what it shows, its material and its colour. And the page itself: background, spacing, what stands above. */
import React, { useRef, useState } from 'react';
import { Copy, CornerUpRight, ImagePlus, Settings2, Trash2, X } from 'lucide-react';
import { getFileUrl } from '../../api/client';
import { GlassButton } from '../../components/GlassUI';
import { BACKS, lookOf, MOST_PAGES, newId, STARTS, TINTS, type HomePage, type Item, type Look, type Options, type Skin } from './board';
import { FORMS, Stepper } from './forms';
import type { FaceProps } from './faces/parts';
import { takePictures } from './faces/Yours';
import { PAGE_ICONS } from './icons';
import { kindOf } from './kinds';
import { Choose, Row, Sheet, Switch } from './Sheet';
import { change, changePage, setItems, setOptions, useHomeStore } from './store';
import { PICTURES } from '../../utils/upright';

const SKINS: { id: Skin | ''; label: string }[] = [{ id: 'solid', label: 'Solid' }, { id: 'clear', label: 'Clear' }, { id: 'color', label: 'Colour' }, { id: 'bare', label: 'None' }];
const Tints: React.FC<{ value: string; onChange: (t: string) => void }> = ({ value, onChange }) => (
  <div className="hs-tints" role="radiogroup" aria-label="Colour">{TINTS.map((t) => <button key={t || 'own'} type="button" role="radio" aria-checked={value === t} aria-label={t || 'Its own colour'} title={t || 'Its own colour'} data-tint={t || undefined} data-testid={`tint-${t || 'own'}`} onClick={() => onChange(t)} />)}</div>
);

export const Inspector: React.FC<{ w: Item; notify: FaceProps['notify']; onSize: (w: number, h: number) => void; onRemove: () => void; onClose: () => void }> = ({ w, notify, onSize, onRemove, onClose }) => {
  const k = kindOf(w.kind)!, F = FORMS[w.kind], pages = useHomeStore((s) => s.home?.pages ?? []), at = useHomeStore((s) => s.home?.at ?? '');
  const patch = (p: Partial<Item>) => changePage((g) => ({ ...g, items: g.items.map((i) => (i.id === w.id ? { ...i, ...p } : i)) }));
  const set = (o: Options) => setOptions(w.id, o, false);
  const double = () => changePage((g) => ({ ...g, items: [...g.items, { ...w, id: newId(), y: Math.max(...g.items.map((i) => i.y + i.h)), x: 0 }] }));
  const send = (to: string) => {
    change((h) => ({ ...h, pages: h.pages.map((p) => (p.id === at ? { ...p, items: p.items.filter((i) => i.id !== w.id) } : p.id === to ? { ...p, items: [...p.items, { ...w, x: 0, y: Math.max(0, ...p.items.map((i) => i.y + i.h)) }] } : p)) }));
    notify(`${k.label} is on “${pages.find((p) => p.id === to)?.name}” now.`, 'success');
    onClose();
  };
  return (
    <Sheet title={k.label} icon={k.icon} onClose={onClose} testId="widget-inspector">
      {F && <section><F w={w} set={set} notify={notify} /></section>}
      <section>
        <h3>Size</h3>
        <div className="hs-pick" role="radiogroup" aria-label="Size">{k.sizes.map(([a, b], i) => <button key={i} type="button" role="radio" aria-checked={w.w === a && (k.own || w.h === b)} data-testid={`inspector-size-${i}`} onClick={() => onSize(a, k.own ? 1 : b)}>{(k.sizes.length === 2 ? ['Small', 'Wide'] : ['Small', 'Medium', 'Large'])[i]}</button>)}</div>
        <Stepper label="Width" value={w.w} min={k.least[0]} max={Math.min(12, k.most[0])} onChange={(v) => onSize(v, w.h)} test="inspector-width" />
        <Stepper label="Height" value={w.h} min={k.least[1]} max={k.most[1]} onChange={(v) => onSize(w.w, v)} test="inspector-height" />
      </section>
      <section>
        <h3>Look</h3>
        {!k.full && <Choose label="Material" value={w.skin} test="skin" options={[{ id: '' as const, label: 'As the page' }, ...SKINS]} onChange={(skin) => patch({ skin })} />}
        {!k.full && <Tints value={w.tint} onChange={(tint) => patch({ tint, skin: tint && !w.skin ? 'color' : w.skin })} />}
        {k.full && <p className="hs-hint">It has a picture or a colour of its own.</p>}
      </section>
      <section className="hs-do">
        {!k.one && <GlassButton variant="ghost" size="sm" onClick={double} testId="widget-double"><Copy className="w-4 h-4" /> Duplicate</GlassButton>}
        {pages.filter((p) => p.id !== at && !(k.one && p.items.some((i) => i.kind === w.kind))).map((p) => <GlassButton key={p.id} variant="ghost" size="sm" onClick={() => send(p.id)}><CornerUpRight className="w-4 h-4" /> To “{p.name}”</GlassButton>)}
        <GlassButton variant="ghost" size="sm" onClick={onRemove} testId="inspector-remove"><Trash2 className="w-4 h-4" /> Take away</GlassButton>
      </section>
    </Sheet>
  );
};

export const PageSheet: React.FC<{ page: HomePage; notify: FaceProps['notify']; onTidy: () => void; onClose: () => void }> = ({ page, notify, onTidy, onClose }) => {
  const look = lookOf(page), dir = useHomeStore((s) => s.dir), many = useHomeStore((s) => (s.home?.pages.length ?? 1) > 1), input = useRef<HTMLInputElement>(null), [sure, setSure] = useState(false);
  const set = (p: Partial<Look>, quiet = false) => changePage((g) => ({ ...g, look: { ...g.look, ...p } }), quiet);
  const picture = async (f: File | undefined) => {
    if (!f) return;
    const [k] = await takePictures([f], notify);
    if (k) set({ photo: { name: k.name, soft: k.soft, light: k.light }, back: 'photo' });
  };
  return (
    <Sheet title="This page" icon={Settings2} onClose={onClose} testId="home-page-sheet">
      <section>
        <Row label="Name" wide><input className="hs-text" value={page.name} maxLength={40} aria-label="Name of the page" data-testid="page-name" onChange={(e) => changePage((g) => ({ ...g, name: e.target.value }), true)} /></Row>
        <div className="hs-icons" role="radiogroup" aria-label="Icon">{Object.entries(PAGE_ICONS).map(([id, I]) => <button key={id} type="button" role="radio" aria-checked={page.icon === id} aria-label={id} onClick={() => changePage((g) => ({ ...g, icon: id }))}><I size={17} /></button>)}</div>
      </section>
      <section>
        <h3>Background</h3>
        <div className="hs-backs" role="radiogroup" aria-label="Background">
          {BACKS.map((b) => <button key={b || 'theme'} type="button" role="radio" aria-checked={look.back === b} aria-label={b || 'The one chosen in Settings'} title={b || 'The one chosen in Settings'} data-back={b || 'theme'} data-testid={`back-${b || 'theme'}`} onClick={() => set({ back: b })} />)}
          {look.photo && <button type="button" role="radio" aria-checked={look.back === 'photo'} aria-label="Your picture" style={{ backgroundImage: `url("${getFileUrl(`${dir}/${look.photo.soft}`, true)}")` }} onClick={() => set({ back: 'photo' })} />}
          <button type="button" className="hs-plus" aria-label="A picture of yours" title="A picture of yours" data-testid="back-picture" onClick={() => input.current?.click()}><ImagePlus size={18} /></button>
        </div>
        <input ref={input} type="file" accept={PICTURES} hidden data-testid="back-picture-input" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void picture(f); }} />
        {look.back === 'photo' && (
          <>
            <label className="hs-slide"><span>Veil</span><input type="range" min={0} max={80} value={look.veil} onChange={(e) => set({ veil: Number(e.target.value) }, true)} /><b>{look.veil}%</b></label>
            <Switch label="Blurred" on={look.blur} onChange={(blur) => set({ blur })} />
          </>
        )}
      </section>
      <section>
        <h3>Widgets</h3>
        <Row label="Material" wide><Choose label="Material" value={look.skin} test="page-skin" options={SKINS as { id: Skin; label: string }[]} onChange={(skin) => set({ skin })} /></Row>
        <Row label="Height" wide><Choose label="Height" value={look.size} test="page-size" options={[{ id: 'small', label: 'Low' }, { id: 'normal', label: 'Normal' }, { id: 'large', label: 'High' }]} onChange={(size) => set({ size })} /></Row>
        <Row label="Space" wide><Choose label="Space" value={look.gap} test="page-gap" options={[{ id: 'tight', label: 'Tight' }, { id: 'normal', label: 'Normal' }, { id: 'airy', label: 'Airy' }]} onChange={(gap) => set({ gap })} /></Row>
        <Row label="Corners" wide><Choose label="Corners" value={look.corners} test="page-corners" options={[{ id: 'square', label: 'Small' }, { id: 'normal', label: 'Normal' }, { id: 'round', label: 'Round' }]} onChange={(corners) => set({ corners })} /></Row>
      </section>
      <section>
        <h3>Page</h3>
        <Switch label="Keeps itself in order" text="When something comes, goes or changes size, the rest is arranged again" on={page.tidy} test="page-tidy" onChange={(tidy) => { changePage((g) => ({ ...g, tidy })); if (tidy) onTidy(); }} />
        <Switch label="The sentence at the top" on={look.greeting} test="page-greeting" onChange={(greeting) => set({ greeting })} />
        <Switch label="The bar for links and files" on={look.link} test="page-link" onChange={(link) => set({ link })} />
        <Switch label="As wide as the window" on={look.wide} test="page-wide" onChange={(wide) => set({ wide })} />
      </section>
      <section className="hs-do">
        <h3>Begin again with</h3>
        <div className="hs-starts">{STARTS.map((s) => { const I = PAGE_ICONS[s.icon]; return <button key={s.id} type="button" data-testid={`begin-${s.id}`} onClick={() => { setItems(s.items()); if (s.look) set(s.look, true); window.setTimeout(onTidy, 60); }}><I size={16} /><span><strong>{s.name}</strong><small>{s.text}</small></span></button>; })}</div>
        {many && (sure
          ? <span className="hs-sure"><em>Everything on it goes with it.</em><GlassButton variant="danger" size="sm" testId="page-delete-sure" onClick={() => { change((h) => { const pages = h.pages.filter((p) => p.id !== page.id); return { ...h, pages, at: pages[0].id }; }); onClose(); }}>Delete the page</GlassButton><button type="button" className="nx-icon-btn" aria-label="Keep it" onClick={() => setSure(false)}><X size={15} /></button></span>
          : <GlassButton variant="ghost" size="sm" onClick={() => setSure(true)} testId="page-delete"><Trash2 className="w-4 h-4" /> Delete this page</GlassButton>)}
      </section>
    </Sheet>
  );
};
export { MOST_PAGES };
