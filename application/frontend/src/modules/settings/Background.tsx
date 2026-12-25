/** Settings › Background: a picture or colours behind the whole app, or behind one tool. The pictures stay on this computer. */
import React, { useEffect, useRef, useState } from 'react';
import { Check, ImagePlus, X } from 'lucide-react';
import { getFileUrl } from '../../api/client';
import { NexusSlider } from '../../components/NexusSlider';
import { Group, Row, SwitchRow } from '../../components/Rows';
import { PICTURES } from '../../utils/upright';
import { BACKS, GLASS, type Wall } from '../home/board';
import { takePictures } from '../home/faces/Yours';
import { dropPicture, homeNow, keepPictures, loadHome, oneWall, ownWall, setWall, useHomeStore, wallOf } from '../home/store';
import { TOOLS } from '../home/tools';

const PAGES = [{ id: 'all', label: 'Every page' }, { id: 'home', label: 'Home' }, ...TOOLS.map(({ id, label }) => ({ id: id as string, label }))];
const NAMES: Record<string, string> = { 'w-dusk': 'Dusk glass', 'w-lagoon': 'Lagoon glass', 'w-copper': 'Copper glass', 'w-steel': 'Steel glass', dawn: 'Dawn', dusk: 'Dusk', deep: 'Deep sea', mist: 'Mist', pine: 'Pine', ember: 'Ember', graphite: 'Graphite' };
const COLOURS = BACKS.filter((b) => b && !(GLASS as readonly string[]).includes(b));

export const Background: React.FC<{ notify: (msg: string, tone?: 'success' | 'error' | 'info') => void }> = ({ notify }) => {
  const home = useHomeStore((s) => s.home), dir = useHomeStore((s) => s.dir), lost = useHomeStore((s) => s.error);
  const [at, setAt] = useState('all'), [busy, setBusy] = useState(false), [over, setOver] = useState(false), input = useRef<HTMLInputElement>(null);
  useEffect(() => { if (!homeNow().home) void loadHome(); }, []);
  if (!home) return <Group><Row title={lost ?? 'Reading your backgrounds'} /></Group>;
  const own = ownWall(home, at), wall: Wall = wallOf(home, at), mine = Boolean(own?.back), page = PAGES.find((p) => p.id === at)!;
  const picked = (back: string, name?: string) => (at === 'all' || mine) && wall.back === back && (back !== 'photo' || wall.photo?.name === name);
  const face = (w: Wall): React.CSSProperties | undefined => (w.back === 'photo' && w.photo ? { backgroundImage: `url("${getFileUrl(`${dir}/${w.photo.soft}`, true)}")` } : undefined);
  const take = async (files: File[]) => {
    const some = files.filter((f) => f.type.startsWith('image/') || /\.(jpe?g|png|webp|avif|gif|bmp|tiff?|heic)$/i.test(f.name)).slice(0, 12);
    if (!some.length) return files.length ? notify('This is not a picture.', 'error') : undefined;
    setBusy(true);
    const got = await takePictures(some, notify);
    setBusy(false);
    if (!got.length) return;
    const list = got.map((k) => ({ name: k.name, soft: k.soft, light: k.light }));
    keepPictures(list);
    setWall(at, { back: 'photo', photo: list[0] });
  };
  return (
    <>
      <Group title="Where" note="A page without a background of its own shows the one of every page.">
        <div className="wl-pages" role="radiogroup" aria-label="Where">
          {PAGES.map((p) => {
            const w = wallOf(home, p.id);
            return (
              <button key={p.id} type="button" role="radio" aria-checked={at === p.id} data-testid={`wall-page-${p.id}`} onClick={() => setAt(p.id)}>
                <span className="wl-mini" data-back={w.back === 'photo' ? undefined : w.back || 'theme'} data-mini="" style={face(w)}><i /><b /><b /></span>
                <span>{p.label}{p.id !== 'all' && ownWall(home, p.id)?.back && <em title="Has its own background" />}</span>
              </button>
            );
          })}
        </div>
      </Group>
      <Group title={at === 'all' ? 'Behind every page' : `Behind ${page.label}`} note="Your pictures are copied into NEXUS and never leave this computer.">
        <div
          className="wl-grid"
          role="radiogroup"
          aria-label="Background"
          data-over={over || undefined}
          onDragOver={(e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.stopPropagation(); setOver(true); } }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => { e.preventDefault(); e.stopPropagation(); setOver(false); void take([...e.dataTransfer.files]); }}
        >
          <button type="button" className="wl-add" data-testid="wall-import" disabled={busy} onClick={() => input.current?.click()}><ImagePlus size={24} strokeWidth={1.6} /><strong>{busy ? 'Taking it in' : 'Your picture'}</strong><small>Choose or drop here</small></button>
          <button type="button" role="radio" className="wl-tile" aria-checked={at === 'all' ? !wall.back : !mine} data-testid="wall-none" onClick={() => setWall(at, null)}>
            <span data-back={at === 'all' ? 'theme' : home.backs?.all?.back && home.backs.all.back !== 'photo' ? home.backs.all.back : 'theme'} data-mini="" style={at === 'all' ? undefined : face(wallOf(home, 'all'))} />
            <small>{at === 'all' ? 'The theme' : 'As every page'}</small><Check size={15} />
          </button>
          {(home.shelf ?? []).map((p, i) => (
            <div key={p.name} className="wl-own">
              <button type="button" role="radio" className="wl-tile" aria-checked={picked('photo', p.name)} aria-label={`Your picture ${i + 1}`} data-testid={`wall-photo-${i}`} onClick={() => setWall(at, { back: 'photo', photo: p })}>
                <span><img src={getFileUrl(`${dir}/${p.name}`, true)} alt="" loading="lazy" decoding="async" draggable={false} /></span><Check size={15} />
              </button>
              <button type="button" className="wl-away" aria-label={`Remove your picture ${i + 1}`} title="Remove" data-testid={`wall-away-${i}`} onClick={() => dropPicture(p.name)}><X size={13} /></button>
            </div>
          ))}
          {[...GLASS, ...COLOURS].map((b) => (
            <button key={b} type="button" role="radio" className="wl-tile" aria-checked={picked(b)} data-testid={`wall-${b}`} onClick={() => setWall(at, { back: b })}><span data-back={b} data-mini="" /><small>{NAMES[b]}</small><Check size={15} /></button>
          ))}
        </div>
        <input ref={input} type="file" accept={PICTURES} multiple hidden data-testid="wall-input" onChange={(e) => { const f = [...(e.target.files ?? [])]; e.target.value = ''; void take(f); }} />
      </Group>
      {(at === 'all' ? Boolean(wall.back) : mine) && (
        <Group title="How it looks">
          <Row title="Veil" note="Makes it calmer. Where words need it, NEXUS adds what is missing.">
            <div className="wl-veil"><NexusSlider min={0} max={80} step={1} value={wall.veil} onChange={(veil) => setWall(at, { veil })} ariaLabel="Veil" formatValue={(v) => `${v}%`} testId="wall-veil" /><b>{wall.veil}%</b></div>
          </Row>
          {(wall.back === 'photo' || wall.back.startsWith('w-')) && <SwitchRow title="Blurred" note="Soft shapes and colours instead of the picture." on={wall.blur} onChange={(blur) => setWall(at, { blur })} testId="wall-blur" />}
          {at !== 'all' && <Row title="Use it everywhere"><button type="button" className="rw-btn" data-testid="wall-everywhere" onClick={() => { setWall('all', wall); oneWall(); setAt('all'); }}>Every page</button></Row>}
          {at === 'all' && Object.entries(home.backs ?? {}).some(([k, w]) => k !== 'all' && w.back) && <Row title="Some pages have their own" note="They keep it until you say otherwise."><button type="button" className="rw-btn" data-testid="wall-one" onClick={oneWall}>All the same</button></Row>}
        </Group>
      )}
    </>
  );
};
