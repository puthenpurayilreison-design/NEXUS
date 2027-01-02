/** The drawings of Virus Total. They tell what happens: the lens finds what hides in the page, the beam goes round the computer, the jar
 *  comes down on what is dangerous. Each plays once; only the radar goes on, for as long as NEXUS is really looking. */
import React from 'react';
import type { Level } from './look';

const n = (i: number): React.CSSProperties => ({ '--n': i } as React.CSSProperties);
/** Six legs, two feelers, a shell in two halves. */
const Bug: React.FC<{ size?: number }> = ({ size = 1 }) => (
  <g transform={`scale(${size})`}>
    <g className="vs-legs" fill="none" stroke="#7c2618" strokeWidth="3.2" strokeLinecap="round" strokeLinejoin="round"><path d="M-12-8l-9-4-3-6M-14 1h-11M-12 9l-9 5-2 6" /><path d="M12-8l9-4 3-6M14 1h11M12 9l9 5 2 6" /><path d="M-4-18c-1-6-4-8-8-9M4-18c1-6 4-8 8-9" strokeWidth="2.4" /></g>
    <path d="M-7-15a7.5 6.5 0 0 1 14 0z" fill="#5d1b10" />
    <path d="M0-15c-10 0-14 8-14 16S-8 19 0 19z" fill="#ec5b42" /><path d="M0-15c10 0 14 8 14 16S8 19 0 19z" fill="#d8452d" />
    <g fill="#7c2618"><circle cx="-7.5" cy="-4" r="2.6" /><circle cx="-6.5" cy="7" r="2.6" /><circle cx="7.5" cy="-4" r="2.6" /><circle cx="6.5" cy="7" r="2.6" /></g><path d="M0-15v34" stroke="#7c2618" strokeWidth="1.6" />
    <path d="M-9-9c2-3 4-4 6-4" stroke="#ffb3a3" strokeWidth="2.2" strokeLinecap="round" fill="none" opacity=".8" />
  </g>
);
const Shield: React.FC<{ solid?: boolean }> = ({ solid }) => (
  <g className="vs-shield" data-solid={solid || undefined}>
    <path className="vs-body" d="M0-27c8 6 16 8 24 8v17c0 15-10 25-24 30-14-5-24-15-24-30v-17c8 0 16-2 24-8z" />
    {solid && <path d="M0-27c8 6 16 8 24 8v17c0 15-10 25-24 30z" fill="#000" opacity=".1" />}
    <path className="vs-tick" d="M-10 1l7 8 14-16" />
  </g>
);

/** Nothing chosen yet: a page, a lens that reads it, and what it finds. */
export const FindScene: React.FC = () => (
  <div className="fw-scene sx-scene" aria-hidden="true">
    <svg viewBox="0 0 240 200" width="240" height="200">
      <defs><clipPath id="vs-in"><circle r="37" /></clipPath><linearGradient id="vs-glass" x1="0" y1="0" x2="1" y2="1"><stop stopColor="#eaf6ff" /><stop offset="1" stopColor="#b9dcf5" /></linearGradient></defs>
      <g transform="rotate(-5 110 98)"><rect x="52" y="30" width="106" height="138" rx="13" className="sx-paper" opacity=".55" /></g>
      <rect x="58" y="24" width="108" height="142" rx="13" className="sx-paper" />
      <rect x="72" y="40" width="30" height="30" rx="8" fill="#9bc53d" /><path d="M79 55l5 5 10-11" fill="none" stroke="#fff" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round" />
      <rect x="110" y="44" width="42" height="6" rx="3" className="sx-ink" /><rect x="110" y="57" width="30" height="6" rx="3" className="sx-ink" />
      {[84, 98, 112, 126, 140].map((y, i) => <rect key={y} x="72" y={y} width={[80, 66, 80, 58, 44][i]} height="6" rx="3" className="sx-ink" />)}
      <g transform="translate(150 112)"><g className="vs-glide">
        <path d="M28 28l27 27" stroke="#2c5d84" strokeWidth="13" strokeLinecap="round" /><path d="M31 31l21 21" stroke="#5f9cc9" strokeWidth="4" strokeLinecap="round" />
        <circle r="37" fill="url(#vs-glass)" fillOpacity=".8" />
        <g clipPath="url(#vs-in)"><g className="vs-found"><Bug size={1.05} /></g></g>
        <circle r="37" fill="none" stroke="#2c6f9f" strokeWidth="7" /><path d="M-25-14a29 29 0 0 1 17-15" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" fill="none" opacity=".9" />
      </g></g>
    </svg>
  </div>
);

const SPOTS: [number, number][] = [[62, 36], [120, 28], [180, 38], [200, 80], [174, 118], [40, 78], [68, 116], [94, 60], [150, 66]];
/** This computer, with the nine places lighting up as the beam passes over them. */
export const PcScene: React.FC = () => (
  <svg className="vs-pc" viewBox="0 0 240 176" width="220" height="161" aria-hidden="true">
    <path d="M98 142h44l6 20H92z" className="vs-stand" /><rect x="74" y="160" width="92" height="8" rx="4" className="vs-stand" />
    <rect x="16" y="6" width="208" height="138" rx="15" className="vs-frame" /><rect x="24" y="14" width="192" height="122" rx="9" fill="#0d2233" />
    <clipPath id="vs-screen"><rect x="24" y="14" width="192" height="122" rx="9" /></clipPath>
    <g clipPath="url(#vs-screen)">
      {[28, 54, 82, 110].map((r) => <circle key={r} cx="120" cy="75" r={r} fill="none" stroke="#5fd0e6" strokeOpacity=".2" strokeWidth="1.4" />)}
      <path d="M24 75h192M120 14v122" stroke="#5fd0e6" strokeOpacity=".14" strokeWidth="1.4" />
      <g transform="translate(120 75)"><g className="vs-beam"><path d="M0 0L0-130A130 130 0 0 1 84-99z" fill="url(#vs-light)" /><path d="M0 0L84-99" stroke="#a8ecf7" strokeWidth="1.8" strokeLinecap="round" /></g></g>
      {SPOTS.map(([x, y], i) => <g key={i} transform={`translate(${x} ${y})`}><g className="vs-spot" style={n(Math.round((((Math.atan2(y - 75, x - 120) * 180) / Math.PI + 90 - 40 + 720) % 360) / 40))}><circle r="9" fill="#9bc53d" fillOpacity=".25" /><circle r="4.4" fill="#c3dc5a" /></g></g>)}
      <circle cx="120" cy="75" r="6" fill="#a8ecf7" />
    </g>
    <linearGradient id="vs-light" x1="0" y1="0" x2="1" y2="0"><stop stopColor="#5fd0e6" stopOpacity="0" /><stop offset="1" stopColor="#5fd0e6" stopOpacity=".55" /></linearGradient>
  </svg>
);

/** At work. The ring around it is the share that is really done; without a number there is only the beam. */
export const Radar: React.FC<{ share: number | null; label: string }> = ({ share, label }) => (
  <svg className="vs-radar" viewBox="-50 -50 100 100" width="84" height="84" role="progressbar" aria-label={label} aria-valuenow={share === null ? undefined : Math.round(share * 100)} aria-valuemin={0} aria-valuemax={100}>
    <circle r="36" className="vs-disc" />{[12, 24].map((r) => <circle key={r} r={r} className="vs-line" />)}<path d="M-36 0h72M0-36v72" className="vs-line" />
    <g className="vs-round"><path d="M0 0V-36A36 36 0 0 1 30-20z" className="vs-cone" /><path d="M0 0L30-20" className="vs-hand" /></g>
    {([[-14, -16], [18, 9], [-8, 21]] as const).map(([x, y], i) => <circle key={i} cx={x} cy={y} r="2.8" className="vs-blip" style={n(i)} />)}
    <circle r="45" className="vs-track" />{share !== null && <circle r="45" className="vs-done" pathLength="1" style={{ strokeDashoffset: 1 - Math.min(1, Math.max(0, share)) }} />}
  </svg>
);

/** How it ended, in one picture. */
export const Ending: React.FC<{ level: Level; safe: boolean; unwanted?: boolean; size?: number }> = ({ level, safe, unwanted, size = 92 }) => (
  <svg className="vs-end" data-level={level} data-safe={safe || undefined} viewBox="-50 -50 100 100" width={size} height={size} aria-hidden="true">
    {level === 'quiet' && <><circle r="41" className="vs-halo" />{safe && Array.from({ length: 10 }, (_, i) => <g key={i} transform={`rotate(${i * 36})`}><rect x="-1.6" y="-49" width="3.2" height={i % 2 ? 5 : 8} rx="1.6" className="vs-spark" style={n(i % 2)} /></g>)}<g transform="scale(1.12)"><Shield solid={safe} /></g></>}
    {level === 'danger' && <><ellipse cy="35" rx="36" ry="6" className="vs-floor" /><g transform="translate(0 15)"><g className="vs-caught"><Bug size={0.86} /></g></g>
      <g className="vs-jar"><path d="M-29 35v-49a22 22 0 0 1 22-22H7a22 22 0 0 1 22 22v49z" fill="#bfe6ff" fillOpacity=".2" stroke="#8cc6ea" strokeWidth="3.4" strokeLinejoin="round" /><circle cy="-41" r="5.4" fill="#8cc6ea" /><path d="M-21-9a14 14 0 0 1 9-13M-21 1v9" stroke="#fff" strokeOpacity=".85" strokeWidth="3.4" strokeLinecap="round" fill="none" /></g></>}
    {level === 'watch' && (unwanted
      ? <g className="vs-sway"><rect x="-34" y="-27" width="68" height="52" rx="9" className="vs-card" /><path d="M-34-14h68" className="vs-rule" /><circle cx="-26" cy="-20.5" r="2.4" className="vs-dot" /><path d="M-15-3l15-6v23l-15-6h-5v-11zM6-5a10 10 0 0 1 0 15" className="vs-horn" /><g transform="translate(29 23)"><circle r="11" fill="#d9822b" /><path d="M-4-4l8 8M4-4l-8 8" stroke="#fff" strokeWidth="3.4" strokeLinecap="round" /></g></g>
      : <g className="vs-sway"><path d="M19 19l19 19" className="vs-handle" /><circle r="27" className="vs-pane" /><path d="M-7.5-6.5a7.8 7.8 0 1 1 11.4 7c-2.7 1.4-3.9 2.7-3.9 5.5" className="vs-ask" /><circle cy="12.5" r="2.6" className="vs-dot" /></g>)}
    {level === 'unread' && <><path d="M-22-36h28l18 18v48a6 6 0 0 1-6 6h-40a6 6 0 0 1-6-6v-60a6 6 0 0 1 6-6z" className="vs-card" /><g className="vs-sway" transform="translate(0 8)"><rect x="-12" y="-4" width="24" height="18" rx="5" fill="#7d8797" /><path d="M-7-4v-5a7 7 0 0 1 14 0v5" fill="none" stroke="#7d8797" strokeWidth="4" /></g></>}
  </svg>
);
