import React from 'react';

/* The small scenes of Showcase. Every one is a drawing of 240 × 132 whose parts
   carry a class; styles/showcase.css moves them from somewhere to where they
   stand here. No numbers are shown that would look like a measurement. */

export const Stage: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <svg viewBox="0 0 240 132" focusable="false">
    {children}
  </svg>
);

export const at = (x: number, y: number, r = 0) => `translate(${x} ${y})${r ? ` rotate(${r})` : ''}`;
export const d = (ms: number) => ({ '--d': `${ms}ms` }) as React.CSSProperties;

export const Page: React.FC<{ tone: string; w?: number; h?: number; lines?: number }> = ({ tone, w = 56, h = 74, lines = 4 }) => (
  <g>
    <rect className="sc-shade" x={-w / 2} y={-h / 2 + 3} width={w} height={h} rx="7" />
    <rect className="sc-paper" x={-w / 2} y={-h / 2} width={w} height={h} rx="7" />
    <path d={`M${-w / 2} ${-h / 2 + 7}a7 7 0 0 1 7 -7h${w - 14}a7 7 0 0 1 7 7z`} fill={tone} />
    {Array.from({ length: lines }, (_, i) => (
      <rect key={i} className="sc-line" x={-w / 2 + 8} y={-h / 2 + 18 + i * 11} width={(w - 16) * [1, 0.82, 0.94, 0.55, 0.8][i % 5]} height="4" rx="2" />
    ))}
  </g>
);

export const Photo: React.FC<{ w?: number; h?: number; id: string; warm?: boolean }> = ({ w = 62, h = 46, id, warm }) => (
  <g>
    <rect className="sc-shade" x={-w / 2} y={-h / 2 + 3} width={w} height={h} rx="6" />
    <clipPath id={`sc-${id}`}><rect x={-w / 2} y={-h / 2} width={w} height={h} rx="6" /></clipPath>
    <g clipPath={`url(#sc-${id})`}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} fill={warm ? '#ffcf9e' : '#9fd0ff'} />
      <circle cx={w * 0.2} cy={-h * 0.16} r={h * 0.15} fill={warm ? '#ff7d54' : '#fff3c4'} />
      <path d={`M${-w / 2} ${h * 0.24}L${-w * 0.18} ${-h * 0.12}L${w * 0.1} ${h * 0.2}L${w * 0.26} ${h * 0.02}L${w / 2} ${h * 0.28}V${h / 2}H${-w / 2}z`} fill={warm ? '#b05a8c' : '#3f7fd8'} />
      <path d={`M${-w / 2} ${h * 0.34}Q${-w * 0.1} ${h * 0.14} ${w / 2} ${h * 0.36}V${h / 2}H${-w / 2}z`} fill={warm ? '#6f3d7a' : '#2458a8'} />
    </g>
    <rect x={-w / 2} y={-h / 2} width={w} height={h} rx="6" fill="none" className="sc-edge" />
  </g>
);

export const Chip: React.FC<{ text: string; tone: string; w?: number }> = ({ text, tone, w = 44 }) => (
  <g>
    <rect x={-w / 2} y="-10" width={w} height="20" rx="10" style={{ fill: `color-mix(in srgb, ${tone} 64%, #0b1020)` }} />
    <text textAnchor="middle" y="4" className="sc-chip">{text}</text>
  </g>
);

export const BLUE = 'var(--fk-document)', GREEN = 'var(--fk-image)', VIOLET = 'var(--fk-video)', PINK = 'var(--fk-audio)', AMBER = 'var(--fk-archive)';

/* ---- PDF Studio ---- */
export const JoinScene = () => (
  <Stage>
    <g transform={at(70, 66)}>
      <g className="sc-a sc-from-left" style={d(0)}><g transform={at(-13, -5, -7)}><Page tone={GREEN} /></g></g>
      <g className="sc-a sc-from-top" style={d(130)}><g transform={at(0, 0)}><Page tone={AMBER} /></g></g>
      <g className="sc-a sc-from-right" style={d(260)}><g transform={at(13, 5, 7)}><Page tone={BLUE} /></g></g>
    </g>
    <g transform={at(174, 66)}>
      <g className="sc-a sc-part-left" style={d(1180)}><clipPath id="sc-cut-l"><rect x="-40" y="-50" width="40" height="100" /></clipPath><g clipPath="url(#sc-cut-l)" transform={at(-5, 0)}><Page tone={VIOLET} /></g></g>
      <g className="sc-a sc-part-right" style={d(1180)}><clipPath id="sc-cut-r"><rect x="0" y="-50" width="40" height="100" /></clipPath><g clipPath="url(#sc-cut-r)" transform={at(5, 0)}><Page tone={VIOLET} /></g></g>
      <path className="sc-a sc-draw sc-accent-line" style={d(720)} d="M0 -48V48" pathLength="1" />
    </g>
  </Stage>
);
export const PicturesInScene = () => (
  <Stage>
    <g transform={at(120, 66)}><g className="sc-a sc-rise" style={d(0)}><Page tone={BLUE} w={72} h={100} lines={0} /></g></g>
    <g transform={at(120, 48)}><g className="sc-a sc-throw-left" style={d(260)}><Photo id="in1" w={54} h={36} /></g></g>
    <g transform={at(120, 92)}><g className="sc-a sc-throw-right" style={d(560)}><Photo id="in2" w={54} h={36} warm /></g></g>
  </Stage>
);
export const SmallerScene = ({ tone = BLUE, id = 'pdf' }: { tone?: string; id?: string }) => (
  <Stage>
    <rect className="sc-ghost" x="83" y="14" width="74" height="104" rx="9" data-id={id} />
    <g transform={at(120, 66)}><g className="sc-a sc-press" style={d(420)}><Page tone={tone} w={48} h={66} /></g></g>
    <g className="sc-a sc-plate-top" style={d(0)}><rect className="sc-bar" x="66" y="4" width="108" height="8" rx="4" /></g>
    <g className="sc-a sc-plate-bottom" style={d(0)}><rect className="sc-bar" x="66" y="120" width="108" height="8" rx="4" /></g>
  </Stage>
);
export const PicturesOutScene = () => (
  <Stage>
    <g transform={at(58, 66)}><g className="sc-a sc-rise" style={d(0)}><Page tone={BLUE} w={64} h={88} lines={5} /></g></g>
    <g transform={at(140, 46, -5)}><g className="sc-a sc-out" style={d(360)}><Photo id="o1" w={64} h={44} /></g></g>
    <g transform={at(188, 66, 4)}><g className="sc-a sc-out" style={d(520)}><Photo id="o2" w={64} h={44} warm /></g></g>
    <g transform={at(148, 92, 3)}><g className="sc-a sc-out" style={d(680)}><Photo id="o3" w={64} h={44} /></g></g>
  </Stage>
);
export const MarkScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <g className="sc-a sc-hit" style={d(620)}><Page tone={BLUE} w={78} h={104} lines={6} /></g>
      <circle className="sc-a sc-ripple" style={d(640)} r="34" fill="none" stroke={PINK} strokeWidth="2" />
      <g className="sc-a sc-stamp" style={d(220)}><g transform="rotate(-24)"><rect x="-44" y="-13" width="88" height="26" rx="6" fill="none" stroke={PINK} strokeWidth="2.5" /><text textAnchor="middle" y="6" className="sc-mark">COPY</text></g></g>
    </g>
  </Stage>
);

export const SignScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <g className="sc-a sc-rise" style={d(0)}><Page tone={BLUE} w={92} h={112} lines={4} /></g>
      <path d="M-32 38H32" stroke="#26365c" strokeOpacity="0.35" strokeWidth="1.6" strokeLinecap="round" />
      <path className="sc-a sc-draw sc-ink" style={{ ...d(480), animationDuration: '1100ms' }} pathLength="1" d="M-28 32C-21 10 -13 5 -15 15C-16 28 -24 38 -20 34C-13 26 -10 17 -5 20C-1 23 -10 35 -3 32C4 30 4 16 9 19C13 22 6 34 13 31C20 29 22 21 33 23" />
    </g>
  </Stage>
);
export const NumbersScene = () => (
  <Stage>
    {[0, 1, 2].map((n) => (
      <g key={n} transform={at(62 + n * 58, 62)}>
        <g className="sc-a sc-from-top" style={d(n * 130)}><Page tone={BLUE} w={48} h={66} lines={3} /></g>
        <g className="sc-a sc-pop" style={d(620 + n * 200)}><g transform={at(0, 26)}><circle r="11" stroke="#fff" strokeWidth="2.5" style={{ fill: `color-mix(in srgb, ${BLUE} 70%, #0b1020)` }} /><text textAnchor="middle" y="4.4" className="sc-chip">{n + 1}</text></g></g>
      </g>
    ))}
  </Stage>
);
export const LockPageScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <g className="sc-a sc-hit" style={d(820)}><Page tone={BLUE} w={78} h={104} lines={6} /></g>
      <path className="sc-a sc-pull" style={d(420)} d="M-11 6V-4a11 11 0 0 1 22 0V6" fill="none" stroke="#fff" strokeWidth="8" strokeLinecap="round" />
      <path className="sc-a sc-pull" style={d(420)} d="M-11 6V-4a11 11 0 0 1 22 0V6" fill="none" stroke={AMBER} strokeWidth="5" strokeLinecap="round" />
      <rect x="-20" y="3" width="40" height="32" rx="9" fill={AMBER} stroke="#fff" strokeWidth="2.5" />
      <path d="M0 15v8" stroke="#fff" strokeWidth="4.5" strokeLinecap="round" />
    </g>
  </Stage>
);
export const FindScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <g className="sc-a sc-rise" style={d(0)}><Page tone={GREEN} w={92} h={112} lines={0} /></g>
      {[0, 1, 2, 3, 4, 5].map((i) => <rect key={i} className="sc-line" x="-36" y={-36 + i * 13} width={[72, 58, 68, 40, 64, 48][i]} height="5" rx="2.5" />)}
      <rect className="sc-a sc-type" style={d(760)} x="-36" y="1.5" width="42" height="9" rx="3" fill={AMBER} opacity="0.75" />
      <g className="sc-a sc-throw-right" style={d(260)}><g transform={at(20, 14)}><circle r="21" fill="#fff" fillOpacity="0.22" stroke={BLUE} strokeWidth="5" /><path d="M15.5 15.5L30 30" stroke={BLUE} strokeWidth="8" strokeLinecap="round" /></g></g>
    </g>
  </Stage>
);

/* ---- Compressor ---- */
export const PhotoSmallerScene = () => (
  <Stage>
    <g transform={at(120, 54)}>
      <g className="sc-a sc-rise" style={d(0)}><Photo id="cmp" w={128} h={80} /></g>
      <g className="sc-a sc-sweep" style={d(380)}><rect x="-1.2" y="-46" width="2.4" height="92" rx="1.2" fill="#fff" /><circle r="9" fill="#fff" className="sc-knob" /><path d="M-3.5 -3L-6 0L-3.5 3M3.5 -3L6 0L3.5 3" className="sc-knob-line" /></g>
    </g>
    <rect className="sc-track" x="56" y="111" width="128" height="8" rx="4" />
    <rect className="sc-a sc-shrink" style={d(420)} x="56" y="111" width="50" height="8" rx="4" fill={GREEN} />
  </Stage>
);
export const FilmSmallerScene = () => (
  <Stage>
    <rect className="sc-ghost" x="14" y="39" width="212" height="54" rx="10" />
    <g transform={at(120, 66)}>
      {[0, 1, 2, 3, 4].map((i) => (
        <g key={i} className="sc-a sc-gather" style={{ ...d(260 + Math.abs(i - 2) * 60), '--far': `${(i - 2) * 24}px` } as React.CSSProperties}>
          <g transform={at((i - 2) * 18, 0)}>
            <rect x="-17" y="-23" width="34" height="46" rx="5" fill={VIOLET} />
            <rect x="-13" y="-13" width="26" height="26" rx="3" fill="#fff" opacity={0.28 + i * 0.1} />
            {[-9, 0, 9].map((x) => (
              <g key={x} fill="#fff" opacity="0.75"><rect x={x - 2} y="-20" width="4" height="4" rx="1" /><rect x={x - 2} y="16" width="4" height="4" rx="1" /></g>
            ))}
          </g>
        </g>
      ))}
      <path className="sc-a sc-pop" style={d(900)} d="M-8 -11L12 0L-8 11z" fill="#fff" />
    </g>
  </Stage>
);
export const FolderScene = () => (
  <Stage>
    <g transform={at(120, 72)}>
      <path className="sc-folder-back" d="M-54 -34h34l10 10h64a6 6 0 0 1 6 6v54a6 6 0 0 1 -6 6h-108a6 6 0 0 1 -6 -6v-64a6 6 0 0 1 6 -6z" />
      <g className="sc-a sc-drop-in" style={d(120)}><g transform={at(-28, 4, -6)}><Page tone={BLUE} w={34} h={44} lines={2} /></g></g>
      <g className="sc-a sc-drop-in" style={d(320)}><g transform={at(4, 2, 3)}><Photo id="fold" w={42} h={34} /></g></g>
      <g className="sc-a sc-drop-in" style={d(520)}><g transform={at(34, 4, 8)}><Page tone={PINK} w={34} h={44} lines={2} /></g></g>
      <path className="sc-folder" d="M-60 -6h120v42a6 6 0 0 1 -6 6h-108a6 6 0 0 1 -6 -6z" />
      <path className="sc-a sc-draw sc-zip" style={d(1150)} d="M0 -6V42" pathLength="48" />
      <g className="sc-a sc-pull" style={d(1150)}><rect x="-6" y="24" width="12" height="15" rx="4" fill="#fff" /><circle cy="33" r="2.4" fill={AMBER} /></g>
    </g>
  </Stage>
);

/** The same folder with its zip pulled down: what was packed comes out. */
export const UnpackScene = () => (
  <Stage>
    <g transform={at(120, 78)}>
      <path className="sc-folder-back" d="M-54 -28h34l9 9h65a6 6 0 0 1 6 6v49a6 6 0 0 1 -6 6h-108a6 6 0 0 1 -6 -6v-58a6 6 0 0 1 6 -6z" />
      <g className="sc-a sc-rise" style={d(260)}><g transform={at(-35, -27, -12)}><Page tone={BLUE} w={36} h={48} lines={2} /></g></g>
      <g className="sc-a sc-rise" style={d(560)}><g transform={at(36, -26, 12)}><Page tone={PINK} w={36} h={48} lines={2} /></g></g>
      <g className="sc-a sc-rise" style={d(410)}><g transform={at(0, -38, -2)}><Photo id="unp" w={48} h={38} warm /></g></g>
      <path className="sc-folder" d="M-60 -6h42l18 23l18 -23h42v42a6 6 0 0 1 -6 6h-108a6 6 0 0 1 -6 -6z" />
      <path className="sc-zip" d="M0 17V42" pathLength="25" />
      <g className="sc-a sc-pop" style={d(80)}><rect x="-6" y="12" width="12" height="15" rx="4" fill="#fff" /><circle cy="21" r="2.4" fill={AMBER} /></g>
    </g>
  </Stage>
);

/* ---- Converter ---- */
export const Turn: React.FC<{ from: string; to: string; tone: string; x: number; y: number }> = ({ from, to, tone, x, y }) => (
  <g transform={at(x, y)}>
    <g className="sc-a sc-old" style={d(760)} data-old="true"><Chip text={from} tone="var(--fk-other)" w={48} /></g>
    <g className="sc-a sc-new" style={d(760)}><Chip text={to} tone={tone} w={48} /></g>
  </g>
);
export const ToVideoScene = () => (
  <Stage>
    <g transform={at(120, 58)}>
      <g className="sc-a sc-turn" style={d(420)}>
        <rect className="sc-shade" x="-52" y="-33" width="104" height="70" rx="12" /><rect x="-52" y="-36" width="104" height="70" rx="12" fill={VIOLET} />
        <path d="M-11 -17L19 -1L-11 15z" fill="#fff" />
      </g>
    </g>
    <Turn from="MOV" to="MP4" tone={VIOLET} x={120} y={112} />
  </Stage>
);
export const ToSoundScene = () => (
  <Stage>
    {Array.from({ length: 23 }, (_, i) => {
      const h = 10 + 46 * Math.abs(Math.sin(i * 0.52)) * Math.sin(((i + 1) / 24) * Math.PI);
      return <rect key={i} className="sc-a sc-beat" style={d(i * 34)} x={44 + i * 6.7} y={54 - h / 2} width="4" height={h} rx="2" fill={PINK} />;
    })}
    <Turn from="WAV" to="MP3" tone={PINK} x={120} y={112} />
  </Stage>
);
export const ToPictureScene = () => (
  <Stage>
    <g transform={at(120, 54)}><g className="sc-a sc-turn" style={d(420)}><Photo id="cv" w={104} h={74} warm /></g></g>
    <Turn from="PNG" to="JPG" tone={GREEN} x={120} y={112} />
  </Stage>
);
export const ToDocumentScene = () => (
  <Stage>
    <g transform={at(120, 52)}><g className="sc-a sc-turn" style={d(420)}><Page tone={BLUE} w={62} h={82} lines={5} /></g></g>
    <Turn from="DOCX" to="PDF" tone={BLUE} x={120} y={112} />
  </Stage>
);

/* ---- Media Downloader ---- */
const MOSAIC = Array.from({ length: 40 }, (_, i) => i);
export const SharpScene = () => (
  <Stage>
    <g transform={at(120, 66)}>
      <Photo id="sharp" w={156} h={100} />
      {/* Coarse squares give way to the picture. */}
      <g clipPath="url(#sc-sharp)">
        {MOSAIC.map((i) => <rect key={i} className="sc-a sc-clear" style={d(260 + ((i * 37) % 40) * 22)} x={-78 + (i % 8) * 19.5} y={-50 + Math.floor(i / 8) * 20} width="20" height="20.5" fill={['#8fbcf0', '#6d9fe0', '#a9cdf7', '#4d7fc9'][(i * 7 + Math.floor(i / 8)) % 4]} />)}
      </g>
      <g className="sc-a sc-pop" style={d(1250)}><circle r="20" fill="rgba(6,14,36,0.55)" /><path d="M-6 -9L10 0L-6 9z" fill="#fff" /></g>
    </g>
  </Stage>
);
export const OnlySoundScene = () => (
  <Stage>
    <g transform={at(62, 66)}><g className="sc-a sc-rise" style={d(0)}><Photo id="snd" w={76} h={52} warm /></g></g>
    <path className="sc-a sc-draw sc-accent-line" style={d(420)} d="M108 66h14" pathLength="1" />
    {Array.from({ length: 14 }, (_, i) => {
      const h = 12 + 50 * Math.abs(Math.sin(i * 0.8 + 0.6)) * (1 - Math.abs(i - 6.5) / 11);
      return <rect key={i} className="sc-a sc-beat" style={d(560 + i * 42)} x={134 + i * 6.4} y={66 - h / 2} width="3.8" height={h} rx="1.9" fill={PINK} />;
    })}
  </Stage>
);
export const PlaylistScene = () => (
  <Stage>
    {[0, 1, 2, 3].map((i) => (
      <g key={i} transform={at(120, 22 + i * 29.5)}>
        <g className="sc-a sc-from-right" style={d(i * 120)}>
          <rect className="sc-row" x="-92" y="-12" width="184" height="24" rx="8" />
          <rect x="-86" y="-8" width="27" height="16" rx="4" fill={[VIOLET, BLUE, PINK, GREEN][i]} />
          <path d="M-75 -4L-68 0L-75 4z" fill="#fff" />
          <rect className="sc-line" x="-50" y="-2" width={[88, 70, 96, 62][i]} height="4" rx="2" />
        </g>
        <circle className="sc-a sc-pop" style={d(700 + i * 190)} cx="76" r="8" fill="var(--nexus-accent)" />
        <path className="sc-a sc-draw sc-tick" style={d(780 + i * 190)} d="M72 0l3 3.2l5.4 -6" pathLength="1" />
      </g>
    ))}
  </Stage>
);
export const ManyLinksScene = () => (
  <Stage>
    {[0, 1, 2].map((i) => (
      <g key={i}>
        <path className="sc-a sc-draw sc-flow" style={{ ...d(420 + i * 130), stroke: [BLUE, PINK, VIOLET][i] }} d={`M98 ${30 + i * 36}C146 ${30 + i * 36} 140 66 176 66`} pathLength="1" />
        <g transform={at(58, 30 + i * 36)}><g className="sc-a sc-from-left" style={d(i * 110)}>
          <rect className="sc-row" x="-42" y="-11" width="84" height="22" rx="11" />
          <circle cx="-29" r="5" fill={[BLUE, PINK, VIOLET][i]} /><rect className="sc-line" x="-18" y="-2" width={[46, 34, 50][i]} height="4" rx="2" />
        </g></g>
      </g>
    ))}
    <g transform={at(196, 66)}><g className="sc-a sc-pop" style={d(920)}><rect x="-24" y="-24" width="48" height="48" rx="15" fill="var(--nexus-accent)" /><path d="M0 -11V7M-8 0L0 8L8 0M-10 14H10" className="sc-arrow" /></g></g>
  </Stage>
);

/* ---- NEXUS AI ---- */
const Digits: React.FC<{ text: string; x: number; y: number; wait: number; strong?: boolean }> = ({ text, x, y, wait, strong }) => (
  <>
    {[...text].map((c, i) => (
      <g key={i} transform={at(x + i * 15, y)}><text className={`sc-a sc-digit ${strong ? 'sc-strong' : ''}`} style={d(wait + i * 70)} textAnchor="middle">{c}</text></g>
    ))}
  </>
);
export const CalcScene = () => (
  <Stage>
    <Digits text="123×456" x={75} y={56} wait={0} />
    <Digits text="=56088" x={82} y={94} wait={760} strong />
  </Stage>
);
export const WavesScene = () => (
  <Stage>
    {[44, 88].flatMap((y, s) => [1, 2, 3, 4, 5].map((k) => <circle key={`${s}${k}`} className="sc-a sc-ring" style={d(k * 150)} cx="70" cy={y} r={k * 17} fill="none" stroke={s ? VIOLET : BLUE} />))}
    <rect x="0" y="0" width="70" height="132" className="sc-cover" />
    <path className="sc-wall" d="M70 8V37M70 51V81M70 95V124" />
    <rect className="sc-row" x="182" y="10" width="12" height="112" rx="4" />
    {[18, 40, 62, 84, 106].map((y, i) => <rect key={y} className="sc-a sc-fade" style={d(850 + Math.abs(i - 2) * 130)} x="182" y={y} width="12" height="9" rx="2" fill="var(--nexus-accent)" opacity={[0.35, 0.7, 1, 0.7, 0.35][i]} />)}
  </Stage>
);
export const CodeScene = () => (
  <Stage>
    <rect className="sc-row" x="34" y="14" width="172" height="104" rx="12" />
    {[[50, 62, BLUE], [66, 84, VIOLET], [66, 52, GREEN], [50, 30, BLUE]].map(([x, w, tone], i) => <rect key={i} className="sc-a sc-type" style={d(i * 150)} x={x as number} y={32 + i * 20} width={w as number} height="6" rx="3" fill={tone as string} />)}
    <path className="sc-a sc-wave-line" style={d(800)} d="M66 81q4 -5 8 0t8 0t8 0t8 0t8 0t8 0" />
    <g transform={at(178, 75)}><g className="sc-a sc-pop" style={d(1350)}><circle r="13" fill="var(--fk-image)" /><path d="M-5.5 0.5L-1.5 4.5L6 -4" className="sc-tick" /></g></g>
  </Stage>
);
export const BinaryScene = () => (
  <Stage>
    {['N', 'E', 'X', 'U', 'S'].map((c, k) => (
      <g key={c} transform={at(40 + k * 40, 66)}>
        {[...c.charCodeAt(0).toString(2).padStart(8, '0')].map((b, i) => <text key={i} className="sc-a sc-bit" data-old="true" style={d(k * 130 + i * 30)} x={i % 2 ? 7 : -7} y={-32 + Math.floor(i / 2) * 22} textAnchor="middle">{b}</text>)}
        <text className="sc-a sc-digit sc-strong sc-letter" style={d(700 + k * 130)} textAnchor="middle" y="12">{c}</text>
      </g>
    ))}
  </Stage>
);
