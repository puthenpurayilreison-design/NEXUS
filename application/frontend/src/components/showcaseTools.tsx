import React from 'react';
import { AMBER, BLUE, Chip, GREEN, PINK, Page, Photo, Stage, VIOLET, at, d } from './showcaseScenes';

/* The scenes of the tools that had none: NEXUS Security, ImgWorkshop, Transfers, the
   Download Manager, Temp Mail, Temp Number and NEXUS LIVE. Same rules as showcaseScenes:
   240 × 132, every moving part has a class of showcase.css, and the last picture makes
   sense without any movement. */

const RED = 'var(--tone-rose, #ff5a7a)';
const CYAN = 'var(--viz-cpu, #338ced)';

/* ---- NEXUS Security ---- */
export const BlurScene = () => (
  <Stage>
    <g transform={at(120, 64)}>
      <Page tone={GREEN} w={150} h={96} lines={0} />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} className="sc-line" x={-60} y={-26 + i * 15} width={[100, 76, 112, 58][i]} height="5" rx="2.5" />
      ))}
      {/* The name on the second line becomes squares, one after the other. */}
      {Array.from({ length: 9 }, (_, i) => (
        <rect key={i} className="sc-a sc-pop" style={d(420 + i * 70)} x={-62 + i * 9} y={-14} width="8.4" height="10" rx="1.5" fill={['#6b7a99', '#8a97b3', '#56627f'][i % 3]} />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <rect key={`b${i}`} className="sc-a sc-pop" style={d(1100 + i * 70)} x={-62 + i * 10} y={16} width="9.4" height="10" rx="1.5" fill="#1b2236" />
      ))}
    </g>
  </Stage>
);

export const FindScene = () => (
  <Stage>
    <g transform={at(120, 64)}>
      <Page tone={BLUE} w={150} h={96} lines={0} />
      {[0, 1, 2, 3].map((i) => (
        <rect key={i} className="sc-line" x={-60} y={-26 + i * 15} width={[104, 70, 110, 64][i]} height="5" rx="2.5" />
      ))}
      <rect className="sc-a sc-type" style={d(900)} x={-62} y={-17} width="72" height="11" rx="3" fill={AMBER} opacity="0.55" />
      <rect className="sc-a sc-type" style={d(1250)} x={-62} y={13} width="66" height="11" rx="3" fill={AMBER} opacity="0.55" />
      <g className="sc-a sc-sweep" style={d(0)}>
        <rect x="-4" y="-48" width="3" height="96" rx="1.5" fill={CYAN} />
        <rect x="-30" y="-48" width="27" height="96" fill={CYAN} opacity="0.12" />
      </g>
    </g>
    <g transform={at(196, 22)}><g className="sc-a sc-pop" style={d(1500)}><Chip text="IBAN" tone={AMBER} w={46} /></g></g>
  </Stage>
);

export const FlatScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <g className="sc-a sc-plate-top" style={d(0)}><rect x="-66" y="-58" width="132" height="10" rx="5" fill="var(--text-muted)" opacity="0.55" /></g>
      <g className="sc-a sc-press" style={d(0)}><Page tone={VIOLET} w={84} h={70} lines={4} /></g>
      <g className="sc-a sc-plate-bottom" style={d(0)}><rect x="-66" y="48" width="132" height="10" rx="5" fill="var(--text-muted)" opacity="0.55" /></g>
    </g>
  </Stage>
);

export const SealScene = () => (
  <Stage>
    <g transform={at(120, 74)}>
      <circle className="sc-a sc-ripple" style={{ ...d(1300), animationDuration: '900ms' }} r="40" fill="none" stroke={GREEN} strokeWidth="3" />
      <g className="sc-a sc-pull" style={d(1000)}>
        <path d="M-17 -14v-12a17 17 0 0 1 34 0v12" fill="none" stroke="var(--text-secondary)" strokeWidth="7" strokeLinecap="round" />
      </g>
      <g className="sc-a sc-drop-in" style={d(0)}><g transform={at(0, -46, -6)}><Page tone={BLUE} w={30} h={38} lines={2} /></g></g>
      <rect x="-30" y="-14" width="60" height="48" rx="11" fill={GREEN} />
      <circle cy="6" r="6" fill="#fff" />
      <rect x="-2.5" y="6" width="5" height="13" rx="2.5" fill="#fff" />
    </g>
  </Stage>
);

export const KeyFileScene = () => (
  <Stage>
    <g transform={at(78, 66)}><g className="sc-a sc-from-left" style={d(0)}>
      <circle cx="-14" r="15" fill="none" stroke={AMBER} strokeWidth="7" />
      <path d="M1 0H36M26 0V12M34 0V9" stroke={AMBER} strokeWidth="7" strokeLinecap="round" />
    </g></g>
    <g transform={at(166, 66)}><g className="sc-a sc-from-right" style={d(250)}><Page tone={VIOLET} w={42} h={54} lines={3} /></g></g>
    <text className="sc-a sc-pop" style={d(700)} x="122" y="73" textAnchor="middle" fontSize="22" fontWeight="800" fill="var(--text-secondary)">+</text>
  </Stage>
);

export const GuessScene = () => (
  <Stage>
    <g transform={at(120, 60)}>
      {['•', '•', '•', '•', '•', '•', '•', '•'].map((c, i) => (
        <text key={i} className="sc-a sc-pop" style={d(i * 120)} x={-70 + i * 20} y="8" textAnchor="middle" fontSize="30" fill="var(--text-secondary)">{c}</text>
      ))}
      <rect x="-80" y="30" width="160" height="8" rx="4" className="sc-track" />
      <rect className="sc-a sc-type" style={{ ...d(200), animationDuration: '1800ms' }} x="-80" y="30" width="36" height="8" rx="4" fill={RED} />
    </g>
  </Stage>
);

/* ---- NEXUS ImgWorkshop ---- */
export const CutoutScene = () => (
  <Stage>
    <defs>
      <pattern id="sc-check" width="10" height="10" patternUnits="userSpaceOnUse">
        <rect width="10" height="10" fill="#e9edf5" />
        <rect width="5" height="5" fill="#c9d1e0" />
        <rect x="5" y="5" width="5" height="5" fill="#c9d1e0" />
      </pattern>
    </defs>
    <g transform={at(120, 64)}>
      <rect x="-70" y="-48" width="140" height="96" rx="10" fill="url(#sc-check)" />
      <g className="sc-a sc-clear" style={d(700)}><Photo id="iw-bg" w={140} h={96} /></g>
      <g className="sc-a sc-hit" style={d(1150)}>
        <circle cy="-14" r="17" fill="#ffcf9e" />
        <path d="M-34 48a34 34 0 0 1 68 0z" fill={VIOLET} />
      </g>
    </g>
  </Stage>
);

export const PosterScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <rect className="sc-shade" x="-46" y="-53" width="92" height="112" rx="8" />
      <rect x="-46" y="-56" width="92" height="112" rx="8" fill="#1b1340" />
      <g className="sc-a sc-from-top" style={d(0)}><circle cx="18" cy="-26" r="20" fill={PINK} opacity="0.9" /></g>
      <g className="sc-a sc-from-left" style={d(220)}><rect x="-38" y="-6" width="58" height="12" rx="3" fill="#fff" /></g>
      <g className="sc-a sc-from-right" style={d(380)}><rect x="-38" y="12" width="40" height="7" rx="3" fill={AMBER} /></g>
      <g className="sc-a sc-rise" style={d(560)}><rect x="-38" y="34" width="30" height="12" rx="6" fill={CYAN} /></g>
      {/* The snapping guide, there while something is moved. */}
      <path className="sc-a sc-wave-line" style={d(300)} d="M0 -60V60" strokeDasharray="4 4" />
    </g>
  </Stage>
);

export const TypeScene = () => (
  <Stage>
    <g transform={at(120, 70)}>
      <text className="sc-a sc-stamp" style={d(200)} textAnchor="middle" y="6" fontSize="46" fontWeight="900" fill="none" stroke={PINK} strokeWidth="5" opacity="0.45">Aa</text>
      <text className="sc-a sc-stamp" style={d(200)} textAnchor="middle" y="6" fontSize="46" fontWeight="900" fill="#fff">Aa</text>
      <path className="sc-a sc-type" style={d(760)} d="M-40 22H40" stroke={CYAN} strokeWidth="4" strokeLinecap="round" />
    </g>
    <g transform={at(42, 26)}><g className="sc-a sc-pop" style={d(1100)}><Chip text="AI" tone={VIOLET} w={34} /></g></g>
  </Stage>
);

export const LayersScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      {[
        { y: 24, c: BLUE, far: '-40px' },
        { y: 0, c: GREEN, far: '40px' },
        { y: -24, c: PINK, far: '-40px' },
      ].map((l, i) => (
        <g key={i} className="sc-a sc-gather" style={{ ...d(i * 160), '--far': l.far } as React.CSSProperties}>
          <path d={`M0 ${l.y - 18}L52 ${l.y}L0 ${l.y + 18}L-52 ${l.y}z`} fill={l.c} opacity={0.9 - i * 0.12} />
        </g>
      ))}
    </g>
  </Stage>
);

/* ---- NEXUS Transfers ---- */
export const LinkScene = () => (
  <Stage>
    <g transform={at(56, 64)}><g className="sc-a sc-hit" style={d(200)}><Page tone={AMBER} w={46} h={60} lines={3} /></g></g>
    <path className="sc-flow sc-a sc-fade" style={{ ...d(450), stroke: CYAN }} d="M86 64C110 40 130 88 154 64" />
    <g transform={at(184, 64)}><g className="sc-a sc-pop" style={d(800)}>
      <rect x="-34" y="-15" width="68" height="30" rx="15" fill={CYAN} />
      <path d="M-14 0h8M2 0h8M-6 -6a6 6 0 0 0 0 12M6 -6a6 6 0 0 1 0 12" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" />
    </g></g>
  </Stage>
);

const QR_ON = [0, 1, 2, 4, 6, 7, 8, 9, 11, 13, 16, 18, 19, 20, 22, 23, 26, 27, 29, 31, 33, 34, 36, 37, 38, 40, 42, 44, 45, 46, 48];
export const ShareQrScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <rect x="-50" y="-50" width="100" height="100" rx="12" fill="#fff" />
      {QR_ON.map((k, i) => (
        <rect key={k} className="sc-a sc-pop" style={d(i * 28)} x={-42 + (k % 7) * 12} y={-42 + Math.floor(k / 7) * 12} width="11" height="11" rx="2.5" fill="#0f1a33" />
      ))}
    </g>
  </Stage>
);

export const ExpireScene = () => (
  <Stage>
    <g transform={at(120, 64)}>
      <circle r="44" fill="none" stroke="var(--nx-track)" strokeWidth="8" />
      <circle className="sc-a sc-draw" style={d(100)} r="44" fill="none" stroke={AMBER} strokeWidth="8" strokeLinecap="round" pathLength={1} strokeDasharray="0.72 1" transform="rotate(-90)" />
      <g className="sc-a sc-turn" style={d(900)}><Page tone={AMBER} w={36} h={46} lines={2} /></g>
    </g>
  </Stage>
);

/* ---- Download Manager ---- */
export const ResumeScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <rect x="-88" y="-6" width="176" height="12" rx="6" className="sc-track" />
      <rect className="sc-a sc-type" style={{ ...d(0), animationDuration: '1500ms' }} x="-88" y="-6" width="128" height="12" rx="6" fill={CYAN} />
      <g transform={at(0, -34)}>
        <g className="sc-a sc-old" style={d(700)} data-old="true">
          <rect x="-9" y="-10" width="6" height="20" rx="2" fill="var(--text-secondary)" /><rect x="3" y="-10" width="6" height="20" rx="2" fill="var(--text-secondary)" />
        </g>
        <g className="sc-a sc-new" style={d(700)}><path d="M-7 -11L11 0L-7 11z" fill={GREEN} /></g>
      </g>
      <text className="sc-a sc-fade" style={d(1100)} x="0" y="34" textAnchor="middle" fontSize="12" fontWeight="650" fill="var(--text-secondary)">from where it stopped</text>
    </g>
  </Stage>
);

export const SpeedScene = () => (
  <Stage>
    <g transform={at(120, 92)}>
      <path d="M-62 0A62 62 0 0 1 62 0" fill="none" stroke="var(--nx-track)" strokeWidth="10" strokeLinecap="round" />
      <path className="sc-a sc-draw" style={d(100)} d="M-62 0A62 62 0 0 1 31 -53.7" pathLength={1} strokeDasharray="1 1" fill="none" stroke={CYAN} strokeWidth="10" strokeLinecap="round" />
      <g className="sc-a sc-turn" style={d(200)}>
        <path d="M0 0L28 -44" stroke="var(--text-primary)" strokeWidth="4" strokeLinecap="round" />
      </g>
      <circle r="7" fill="var(--text-primary)" />
    </g>
  </Stage>
);

export const BrowserScene = () => (
  <Stage>
    <g transform={at(120, 62)}>
      <rect className="sc-shade" x="-84" y="-45" width="168" height="96" rx="10" />
      <rect x="-84" y="-48" width="168" height="96" rx="10" className="sc-row" />
      <circle cx="-72" cy="-38" r="3.5" fill="#ff5f57" /><circle cx="-61" cy="-38" r="3.5" fill="#febc2e" /><circle cx="-50" cy="-38" r="3.5" fill="#28c840" />
      <rect x="-36" y="-42" width="96" height="9" rx="4.5" className="sc-track" />
      <g className="sc-a sc-hit" style={d(500)}>
        <rect x="-36" y="-6" width="72" height="24" rx="12" fill={CYAN} />
        <path d="M0 -1v13M-6 6l6 6 6-6" stroke="#fff" strokeWidth="2.6" fill="none" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <circle className="sc-a sc-ripple" style={{ ...d(520), animationDuration: '700ms' }} cy="6" r="22" fill="none" stroke={CYAN} strokeWidth="2" />
      <g className="sc-a sc-drop-in" style={d(900)}><g transform={at(62, 30)}><Chip text="ZIP" tone={AMBER} w={36} /></g></g>
    </g>
  </Stage>
);

/* ---- Temp Mail ---- */
export const InboxScene = () => (
  <Stage>
    {[0, 1, 2].map((i) => (
      <g key={i} transform={at(120, 32 + i * 32)}><g className="sc-a sc-drop-in" style={d(i * 260)}>
        <rect x="-86" y="-13" width="172" height="26" rx="9" className="sc-row" />
        <circle cx="-70" r="7" fill={[CYAN, GREEN, PINK][i]} />
        <rect x="-56" y="-6" width={[70, 92, 60][i]} height="5" rx="2.5" className="sc-line" />
        <rect x="-56" y="3" width={[110, 74, 98][i]} height="4" rx="2" className="sc-line" />
      </g></g>
    ))}
  </Stage>
);

export const CodeMailScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <rect x="-70" y="-44" width="140" height="88" rx="12" className="sc-row" />
      <path d="M-70 -32L0 6L70 -32" fill="none" stroke="var(--text-muted)" strokeWidth="2" opacity="0.6" />
      {['4', '8', '1', '9', '0', '6'].map((c, i) => (
        <text key={i} className="sc-a sc-digit sc-digit-small" style={d(500 + i * 110)} x={-45 + i * 18} y="30" textAnchor="middle">{c}</text>
      ))}
    </g>
    <g transform={at(200, 22)}><g className="sc-a sc-pop" style={d(1300)}><Chip text="COPY" tone={GREEN} w={46} /></g></g>
  </Stage>
);

export const AliasScene = () => (
  <Stage>
    <g transform={at(120, 54)}>
      <circle r="26" fill={CYAN} />
      <text y="9" textAnchor="middle" fontSize="28" fontWeight="800" fill="#fff">@</text>
    </g>
    <g transform={at(120, 104)}>
      <rect x="-82" y="-12" width="164" height="24" rx="12" className="sc-row" />
      <rect className="sc-a sc-type" style={d(500)} x="-70" y="-3" width="112" height="6" rx="3" fill="var(--text-secondary)" opacity="0.7" />
    </g>
  </Stage>
);

/* ---- Temp Number ---- */
export const PhoneScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <rect className="sc-shade" x="-34" y="-55" width="68" height="114" rx="14" />
      <rect x="-34" y="-58" width="68" height="114" rx="14" fill="#1b2236" />
      <rect x="-28" y="-50" width="56" height="98" rx="9" fill="var(--solid-card-bg, #0f1730)" />
      {[0, 1, 2].map((i) => (
        <rect key={i} className="sc-a sc-rise" style={d(250 + i * 260)} x={i % 2 ? -22 : -14} y={-38 + i * 26} width="36" height="18" rx="9" fill={i % 2 ? GREEN : '#3a4566'} />
      ))}
    </g>
  </Stage>
);

export const OtpScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      {['3', '1', '7', '5', '2', '8'].map((c, i) => (
        <g key={i} transform={at(-75 + i * 30, 0)}>
          <rect x="-12" y="-20" width="24" height="40" rx="7" className="sc-row" />
          <text className="sc-a sc-digit sc-digit-small" style={d(300 + i * 110)} y="8" textAnchor="middle">{c}</text>
        </g>
      ))}
    </g>
  </Stage>
);

export const CountriesScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <circle r="44" fill="none" stroke="var(--text-muted)" strokeWidth="2" opacity="0.5" />
      <ellipse rx="18" ry="44" fill="none" stroke="var(--text-muted)" strokeWidth="2" opacity="0.4" />
      <path d="M-44 0H44M-38 -22H38M-38 22H38" stroke="var(--text-muted)" strokeWidth="2" opacity="0.4" />
      {[[-22, -16, PINK], [20, -8, CYAN], [4, 22, GREEN], [-12, 10, AMBER]].map(([x, y, c], i) => (
        <circle key={i} className="sc-a sc-pop" style={d(300 + i * 160)} cx={x as number} cy={y as number} r="6" fill={c as string} />
      ))}
    </g>
  </Stage>
);

/* ---- NEXUS LIVE ---- */
export const TvScene = () => (
  <Stage>
    <g transform={at(120, 60)}>
      <rect className="sc-shade" x="-74" y="-43" width="148" height="88" rx="10" />
      <rect x="-74" y="-46" width="148" height="88" rx="10" fill="#0d1328" />
      <g className="sc-a sc-clear" style={d(500)}><rect x="-66" y="-38" width="132" height="72" rx="6" fill="#26304d" /></g>
      <g className="sc-a sc-fade" style={{ ...d(700), animationDuration: '700ms' }}>
        <clipPath id="sc-tv"><rect x="-66" y="-38" width="132" height="72" rx="6" /></clipPath>
        <g clipPath="url(#sc-tv)"><Photo id="tv" w={132} h={72} warm /></g>
      </g>
      <rect x="-20" y="46" width="40" height="6" rx="3" fill="var(--text-muted)" opacity="0.5" />
    </g>
    <g transform={at(196, 24)}><g className="sc-a sc-pop" style={d(1100)}><Chip text="LIVE" tone={RED} w={42} /></g></g>
  </Stage>
);

export const ChannelsScene = () => (
  <Stage>
    {[0, 1, 2, 3].map((i) => (
      <g key={i} transform={at(120, 26 + i * 27)}><g className="sc-a sc-from-right" style={d(i * 150)}>
        <rect x="-90" y="-11" width="180" height="22" rx="8" className="sc-row" />
        <rect x="-82" y="-6" width="20" height="12" rx="3" fill={[CYAN, PINK, GREEN, AMBER][i]} />
        <rect x="-54" y="-2.5" width={[80, 64, 96, 70][i]} height="5" rx="2.5" className="sc-line" />
      </g></g>
    ))}
  </Stage>
);

export const GuideScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      {[0, 1, 2].map((r) => (
        <g key={r}>
          {[0, 1, 2].map((c) => (
            <rect key={c} className="sc-a sc-type" style={d(r * 180 + c * 90)} x={-90 + c * 61 + (r % 2) * 14} y={-36 + r * 26} width={c === 2 ? 40 : 56} height="20" rx="6" fill={[BLUE, VIOLET, GREEN][(r + c) % 3]} opacity="0.75" />
          ))}
        </g>
      ))}
      <path className="sc-a sc-sweep" style={d(0)} d="M0 -46V46" stroke={RED} strokeWidth="2.5" />
    </g>
  </Stage>
);
