/**
 * The twelve scenes of Moment.tsx, one for each kind of work: the file itself, as a thing with a front, a back and a
 * thickness, and what was done to it. What moves is in styles/moment.css, each movement with its own name (t-end-…).
 */
import React from 'react';
import type { Finish, FinishKind } from '../utils/finish';
import { SUPPLIED_PLATFORM_LOGOS } from '../utils/platformDetect';

type V = React.CSSProperties & Record<`--${string}`, string | number>;
const many = (n: number): number[] => Array.from({ length: n }, (_, i) => i);
/** "Holiday.zip" says ZIP on its card; what has no ending says what it is. */
const endingOf = (f: Finish, or: string): string => /\.(\w{1,4})$/.exec(f.text ?? '')?.[1].toUpperCase() ?? or;

const Card: React.FC<{ label: string; back?: string; name?: string; tone?: boolean; style?: V }> = ({ label, back, name = '', tone, style }) => (
  <div className={`ms-card ${name}`} data-tone={tone || undefined} style={style}>
    <i className="ms-core" /><i className="ms-core ms-core-2" />
    <div className="ms-front"><u /><u /><u /><b>{label.slice(0, 4)}</b></div>
    <div className="ms-back"><u /><u /><u /><b>{(back ?? label).slice(0, 4)}</b></div>
  </div>
);

const SCENES: Record<FinishKind, (f: Finish) => React.ReactNode> = {
  // It falls out of the light onto a plate of water, which gives way.
  download: (f) => <><i className="ms-beam" />{many(3).map((i) => <i key={i} className="ms-ripple" style={{ '--n': i } as V} />)}<Card name="ms-fall" label={endingOf(f, 'FILE')} tone /></>,
  // A strip of film runs through and stops at the right picture: a screen of the shape of its site, with the logo of its site.
  video: (f) => <><div className="ms-reel"><div className="ms-strip">{many(7).map((i) => <span key={i} style={{ '--n': i } as V} />)}</div></div><div className="ms-screen" data-site={f.site ?? 'other'}>{f.site ? <img src={SUPPLIED_PLATFORM_LOGOS[f.site].assetPath} alt="" draggable={false} data-testid="moment-logo" data-platform={f.site} /> : <svg viewBox="0 0 24 24"><path d={f.sound ? 'M9 17.5V6l10-2v11.5M9 17.5a2.5 2.5 0 1 1-2.5-2.5A2.5 2.5 0 0 1 9 17.5zm10-2a2.5 2.5 0 1 1-2.5-2.5 2.5 2.5 0 0 1 2.5 2.5z' : 'M12 4v11m0 0 4.5-4.5M12 15l-4.5-4.5M5 19.5h14'} className="ms-line" /></svg>}</div></>,
  // It turns in the air while a hoop goes over it: another format on the other side.
  convert: (f) => <><i className="ms-hoop ms-hoop-far" /><Card name="ms-turn" label={f.from ?? 'OLD'} back={f.to ?? 'NEW'} /><i className="ms-hoop ms-hoop-near" /></>,
  // Two plates, three blows, as far as it really became smaller.
  compress: (f) => <div className="ms-fill" style={{ '--left': Math.max(0.42, 1 - (f.share ?? 0.5) * 0.75) } as V}><Card name="ms-pressed" label={endingOf(f, 'FILE')} tone /><i className="ms-plate ms-plate-top" /><i className="ms-plate ms-plate-low" /></div>,
  // Loose sheets come from all sides, square up, and are stamped.
  pdf: () => <>{many(5).map((i) => <span key={i} className="ms-sheet" style={{ '--n': i, '--x': `${[-150, 140, -110, 160, 0][i]}px`, '--y': `${[-40, -80, 90, 60, -140][i]}px`, '--r': `${[-50, 38, 64, -70, 24][i]}deg` } as V}><u /><u /><u /></span>)}<b className="ms-stamp">PDF</b></>,
  // Two halves of steel close around it, and the bow snaps shut.
  lock: (f) => <><Card name="ms-held" label={endingOf(f, 'FILE')} tone /><i className="ms-half ms-half-l" /><i className="ms-half ms-half-r" /><svg className="ms-bow" viewBox="0 0 60 60"><path d="M15 58V28a15 15 0 0 1 30 0v30" /></svg><i className="ms-key" /></>,
  // The bow jumps, the halves fall away, the file comes out.
  open: (f) => <><svg className="ms-bow ms-bow-up" viewBox="0 0 60 60"><path d="M15 58V28a15 15 0 0 1 30 0v30" /></svg><i className="ms-half ms-half-l ms-off" /><i className="ms-half ms-half-r ms-off" /><Card name="ms-freed" label={endingOf(f, 'FILE')} tone /></>,
  // It goes into the drawer, the door turns shut.
  keep: () => <><div className="ms-safe"><i /></div><Card name="ms-in" label="DOC" /><div className="ms-door"><svg viewBox="0 0 60 60"><circle cx="30" cy="30" r="17" /><path d="M30 13v34M13 30h34" /></svg></div></>,
  // The sheet folds into a plane, loops, and is off.
  send: () => <><svg className="ms-trail" viewBox="0 0 260 260"><path d="M16 214C70 216 98 178 126 146 158 110 196 92 190 62 184 34 142 40 142 74c0 36 44 48 88 12" pathLength="1" /></svg><div className="ms-path"><svg className="ms-plane" viewBox="0 0 120 120"><path d="M110 14 10 54l36 15z" /><path className="ms-wing" d="M110 14 46 69l7 39 18-28z" /><path className="ms-fold" d="M110 14 46 69l7 39z" /></svg></div></>,
  // Dust is drawn into the middle, round and round, and a clean light is left.
  clean: () => <>{many(22).map((i) => <i key={i} className="ms-dust" style={{ '--a': `${i * 47}deg`, '--far': `${96 + (i % 5) * 13}px`, '--late': `${(i * 61) % 300}ms`, '--s': 0.6 + (i % 4) * 0.28 } as V} />)}<i className="ms-whirl" /><svg className="ms-star" viewBox="0 0 120 120"><path d="M60 8c6 34 18 46 52 52-34 6-46 18-52 52-6-34-18-46-52-52 34-6 46-18 52-52z" /></svg></>,
  // The background comes off like the back of a sticker.
  image: () => <><div className="ms-clear" /><svg className="ms-figure" viewBox="0 0 120 100"><path d="M22 100c2-28 18-38 38-38s36 10 38 38zM60 56a19 19 0 1 0 0-38 19 19 0 0 0 0 38z" /></svg><div className="ms-peel"><svg viewBox="0 0 120 100"><circle cx="92" cy="22" r="10" /><path d="M0 100V70l28-24 30 26 22-16 40 30v14z" /></svg></div></>,
  // A hand of cards becomes one deck.
  many: () => <>{many(4).map((i) => <Card key={i} name="ms-dealt" label="" tone={i === 3} style={{ '--n': i, '--r': `${(i - 1.5) * 19}deg`, '--x': `${(i - 1.5) * 44}px` } as V} />)}</>,
};
export const MomentScene: React.FC<{ f: Finish }> = ({ f }) => <div className="ms" aria-hidden="true">{SCENES[f.kind](f)}</div>;
