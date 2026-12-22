/** The small scenes of Moment.tsx, one for each kind of work. Drawn on 120 × 120; what moves is in styles/moment.css. */
import React from 'react';
import type { Finish, FinishKind } from '../utils/finish';

const Text: React.FC<{ x: number; y: number; children: React.ReactNode; size?: number; fill?: string }> = ({ x, y, children, size = 15, fill = '#fff' }) => (
  <text x={x} y={y} textAnchor="middle" fontSize={size} fontWeight="700" fill={fill} style={{ letterSpacing: '-0.02em' }}>{children}</text>
);

const SCENES: Record<FinishKind, (f: Finish) => React.ReactNode> = {
  // The clapper of a film shuts.
  video: () => (
    <g>
      <rect x="28" y="54" width="64" height="40" rx="7" className="mo-a" />
      <path d="M53 65.5v17l15-8.5z" fill="#fff" className="mo-play" />
      <g className="mo-clap"><rect x="28" y="38" width="64" height="13" rx="4" className="mo-b" /><path d="M36 38h10l-6 13H30zM56 38h10l-6 13H50zM76 38h10l-6 13H70z" fill="#fff" opacity="0.88" /></g>
    </g>
  ),
  // An arrow falls into its place, and the place gives way.
  download: () => (
    <g>
      <g className="mo-fall"><path d="M60 24v36M45 47l15 15 15-15" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" /></g>
      <path className="mo-tray" d="M30 72v12a9 9 0 0 0 9 9h42a9 9 0 0 0 9-9V72" fill="none" strokeWidth="8" strokeLinecap="round" strokeLinejoin="round" />
    </g>
  ),
  // The same page, turned: another format on its other side.
  convert: (f) => (
    <g className="mo-turn">
      <g className="mo-front"><rect x="34" y="26" width="52" height="68" rx="9" fill="#fff" opacity="0.94" /><path d="M43 42h34M43 52h24" stroke="#b9c3d6" strokeWidth="5" strokeLinecap="round" /><Text x={60} y={83} fill="#5b667c">{(f.from ?? '').slice(0, 4)}</Text></g>
      <g className="mo-back"><rect x="34" y="26" width="52" height="68" rx="9" className="mo-a" /><path d="M43 42h34M43 52h24" stroke="#fff" strokeOpacity="0.55" strokeWidth="5" strokeLinecap="round" /><Text x={60} y={83}>{(f.to ?? '').slice(0, 4)}</Text></g>
    </g>
  ),
  // Two plates press a block, as far as it really got smaller.
  compress: (f) => (
    <g style={{ '--left': Math.max(0.26, 1 - (f.share ?? 0.5)) } as React.CSSProperties}>
      <rect x="37" y="37" width="46" height="46" rx="9" className="mo-a mo-block" />
      <g className="mo-top"><rect x="28" y="22" width="64" height="9" rx="4.5" fill="#fff" /><path d="M60 8v14" stroke="#fff" strokeWidth="6" strokeLinecap="round" /></g>
      <g className="mo-low"><rect x="28" y="89" width="64" height="9" rx="4.5" fill="#fff" /><path d="M60 98v14" stroke="#fff" strokeWidth="6" strokeLinecap="round" /></g>
    </g>
  ),
  // Loose sheets become one.
  pdf: () => (
    <g>
      {[0, 1, 2].map((i) => <g key={i} className={`mo-sheet mo-sheet-${i}`}><rect x="37" y="28" width="46" height="62" rx="7" fill="#fff" stroke="#cfd7e6" /><path d="M45 42h30M45 51h30M45 60h20" stroke="#c4cddd" strokeWidth="4" strokeLinecap="round" /></g>)}
      <g className="mo-stamp"><rect x="52" y="66" width="38" height="20" rx="6" className="mo-a" /><Text x={71} y={81} size={13}>PDF</Text></g>
    </g>
  ),
  lock: () => (
    <g>
      <path className="mo-shackle" d="M44 58V44a16 16 0 0 1 32 0v14" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" />
      <rect x="33" y="56" width="54" height="42" rx="11" className="mo-a" />
      <g className="mo-key"><circle cx="60" cy="73" r="5.4" fill="#fff" /><path d="M60 75v11" stroke="#fff" strokeWidth="5" strokeLinecap="round" /></g>
    </g>
  ),
  open: () => (
    <g>
      <path className="mo-shackle mo-shackle-up" d="M44 58V44a16 16 0 0 1 32 0v14" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" />
      <rect x="33" y="56" width="54" height="42" rx="11" className="mo-a" />
      <g className="mo-key"><circle cx="60" cy="73" r="5.4" fill="#fff" /><path d="M60 75v11" stroke="#fff" strokeWidth="5" strokeLinecap="round" /></g>
    </g>
  ),
  keep: () => (
    <g>
      <g className="mo-slip"><rect x="40" y="22" width="40" height="52" rx="6" fill="#fff" /><circle cx="60" cy="38" r="7" fill="#c4cddd" /><path d="M48 54h24M48 62h16" stroke="#c4cddd" strokeWidth="4" strokeLinecap="round" /></g>
      <path d="M26 62h68v26a9 9 0 0 1-9 9H35a9 9 0 0 1-9-9z" className="mo-a" />
      <circle cx="60" cy="79" r="6" fill="#fff" />
    </g>
  ),
  send: () => (
    <g>
      <path className="mo-trail" d="M20 92c22 2 30-22 44-34" fill="none" stroke="#fff" strokeOpacity="0.6" strokeWidth="4" strokeLinecap="round" strokeDasharray="2 9" />
      <g className="mo-plane"><path d="M96 26 26 54l25 11z" fill="#fff" /><path d="M96 26 51 65l5 27 12-19z" className="mo-b" /><path d="M96 26 51 65l5 27z" fill="#fff" opacity="0.55" /></g>
    </g>
  ),
  // Dust runs into the middle and is gone.
  clean: () => (
    <g>
      {Array.from({ length: 12 }, (_, i) => <circle key={i} className="mo-dust" cx={60} cy={60} r={2.4 + (i % 3)} fill="#fff" style={{ '--a': `${i * 30 + (i % 2) * 11}deg`, '--late': `${(i * 37) % 170}ms` } as React.CSSProperties} />)}
      <path className="mo-star" d="M60 26c4 22 12 30 34 34-22 4-30 12-34 34-4-22-12-30-34-34 22-4 30-12 34-34z" fill="#fff" />
    </g>
  ),
  // The background peels away.
  image: () => (
    <g>
      <rect x="27" y="32" width="66" height="56" rx="9" fill="none" stroke="#fff" strokeOpacity="0.7" strokeWidth="3" strokeDasharray="6 6" />
      <g className="mo-peel"><rect x="27" y="32" width="66" height="56" rx="9" className="mo-b" /><circle cx="78" cy="46" r="6" fill="#fff" opacity="0.8" /></g>
      <path className="mo-figure" d="M40 88c0-15 9-21 20-21s20 6 20 21zM60 63a11 11 0 1 0 0-22 11 11 0 0 0 0 22z" fill="#fff" />
    </g>
  ),
  many: () => (
    <g>{[0, 1, 2].map((i) => <rect key={i} className={`mo-sheet mo-sheet-${i}`} x="33" y="33" width="54" height="54" rx="12" fill={i === 2 ? 'var(--m1)' : '#fff'} fillOpacity={i === 2 ? 1 : 0.4 + i * 0.25} />)}</g>
  ),
};
export const MomentScene: React.FC<{ f: Finish }> = ({ f }) => <svg className="mo-scene" viewBox="0 0 120 120" aria-hidden="true">{SCENES[f.kind](f)}</svg>;
