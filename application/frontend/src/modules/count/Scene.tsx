/**
 * NX COUNT: the picture behind each countdown, one for every kind. Drawn, so it is sharp at any
 * size; what moves is moved by the style sheet, and only on the card that is looked at.
 * The travel plane and the personal sun stand where the wait really is.
 */
import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { shotOf, shotWorks, Tool3D } from '../../tool3d/Tool3D';
import type { ToolId } from '../../tool3d/list';
import { pictureOf, type Count } from './model';

type Look = Pick<Count, 'look' | 'category' | 'image' | 'film' | 'since_ms' | 'target_ms'>;

/** From 0, when it was written or last happened, to 1, the moment itself. */
export const partOf = (c: Pick<Count, 'since_ms' | 'target_ms'>, now = Date.now()): number =>
  c.target_ms <= c.since_ms ? 1 : Math.min(1, Math.max(0, (now - c.since_ms) / (c.target_ms - c.since_ms)));

const Balloon: React.FC<{ x: number; y: number; r: number; tone: 'a' | 'b' | 'c' }> = ({ x, y, r, tone }) => (
  <g className="nc-balloon" style={{ '--n': x % 7 } as React.CSSProperties}>
    <path d={`M${x} ${y + r * 1.2} q${r * 0.3} ${r * 1.1} ${-r * 0.1} ${r * 2.3}`} className="nc-line" />
    <path d={`M${x - r} ${y} a${r} ${r * 1.04} 0 0 1 ${r * 2} 0 c0 ${r * 0.66} ${-r * 0.6} ${r * 1.12} ${-r} ${r * 1.2} c${-r * 0.4} ${-r * 0.08} ${-r} ${-r * 0.54} ${-r} ${-r * 1.2}z`} className={`nc-tone-${tone}`} />
    <path d={`M${x - r * 0.62} ${y - r * 0.2} a${r * 0.7} ${r * 0.7} 0 0 1 ${r * 0.4} ${-r * 0.5}`} className="nc-shine" />
  </g>
);

const Birthday: React.FC<{ id: string }> = ({ id }) => (
  <g className="nc-obj">
    <circle cx="306" cy="150" r="177" fill={`url(#${id}o)`} />
    <Balloon x={236} y={56} r={17} tone="b" />
    <Balloon x={366} y={42} r={22} tone="a" />
    <Balloon x={338} y={84} r={14} tone="c" />
    <g className="nc-cake">
      <ellipse cx="300" cy="226" rx="80" ry="8" className="nc-shade" />
      <rect x="236" y="178" width="128" height="46" rx="10" className="nc-tone-a" />
      <path d="M236 191 v-4 a9 9 0 0 1 9 -9 h110 a9 9 0 0 1 9 9 v4 q-8 13 -16 0 q-8 20 -16 0 q-8 11 -16 0 q-8 22 -16 0 q-8 14 -16 0 q-8 24 -16 0 q-8 12 -16 0 q-8 17 -16 0z" className="nc-cream" />
      <rect x="256" y="142" width="88" height="38" rx="9" className="nc-tone-b" />
      <path d="M256 154 v-3 a9 9 0 0 1 9 -9 h70 a9 9 0 0 1 9 9 v3 q-6.28571 12 -12.5714 0 q-6.28571 19 -12.5714 0 q-6.28571 10 -12.5714 0 q-6.28571 17 -12.5714 0 q-6.28571 13 -12.5714 0 q-6.28571 20 -12.5714 0 q-6.28571 11 -12.5714 0z" className="nc-cream" />
      {[274, 300, 326].map((x, i) => (
        <g key={x}>
          <rect x={x - 2.5} y="118" width="5" height="25" rx="2" className="nc-cream" />
          <g className="nc-flame" style={{ '--n': i } as React.CSSProperties}>
            <circle cx={x} cy="110" r="22" fill={`url(#${id}h)`} />
            <path d={`M${x} 100 q6.5 8 4 13 a4.6 4.6 0 0 1 -8 0 q-2.500 -5 4 -13z`} fill="#ffc861" />
            <path d={`M${x} 107 q3 4 1.800 6.500 a2.100 2.100 0 0 1 -3.600 0 q-1.200 -2.500 1.800 -6.500z`} fill="#fff6dc" />
          </g>
        </g>
      ))}
      <rect x="256" y="142" width="88" height="38" rx="9" fill={`url(#${id}s)`} /><rect x="236" y="178" width="128" height="46" rx="10" fill={`url(#${id}s)`} />
    </g>
  </g>
);

const Movie: React.FC<{ id: string }> = ({ id }) => (
  <>
    {/* The light of the projector goes out little by little: it ended on a straight edge in the middle of the card. */}
    <path d="M400 66 L40 -60 V280 L400 100z" fill={`url(#${id}b)`} />
    <path d="M400 74 L120 -6 V226 L400 94z" fill={`url(#${id}b)`} />
    <g className="nc-obj"><g className="nc-reel">
      <circle cx="318" cy="120" r="62" className="nc-tone-b" />
      <circle cx="318" cy="120" r="62" className="nc-rim" />
      {[0, 72, 144, 216, 288].map((a) => <circle key={a} cx={318 + 36 * Math.sin((a * Math.PI) / 180)} cy={120 - 36 * Math.cos((a * Math.PI) / 180)} r="14.500" className="nc-hole" />)}
      <circle cx="318" cy="120" r="7" className="nc-hole" />
    </g>
    <path d="M318 182 C270 196 250 214 160 226" className="nc-strip" /></g>
  </>
);

/** Night where the user is: the sun of the trip becomes a moon. */
export const isNight = (hour = new Date().getHours()): boolean => hour < 7 || hour >= 18;
const STARS = [[170, 30], [205, 58], [236, 22], [262, 66], [300, 30], [344, 74], [372, 26], [140, 74], [388, 98], [120, 40]];

const Travel: React.FC<{ at: number; id: string }> = ({ at, id }) => {
  const night = isNight();
  // The way on the picture: an arc from the lower left to the upper right.
  const t = 0.04 + at * 0.92;
  const q = (a: number, b: number, c: number) => (1 - t) ** 2 * a + 2 * (1 - t) * t * b + t * t * c;
  const x = q(212, 262, 388), y = q(158, 44, 56);
  const turn = (Math.atan2((1 - t) * (44 - 158) + t * (56 - 44), (1 - t) * (262 - 212) + t * (388 - 262)) * 180) / Math.PI;
  return (
    <>
      {night && <g className="nc-far">{STARS.map(([x, y], i) => <circle key={x} cx={x} cy={y} r={i % 3 ? 0.9 : 1.5} fill="#fff" className="nc-spark" style={{ '--n': i % 5 } as React.CSSProperties} />)}</g>}
      <g className="nc-far">{night ? <><circle cx="322" cy="112" r="25" fill="#eef2ff" /><circle cx="314" cy="106" r="5" fill="#cdd6ee" /><circle cx="329" cy="119" r="7" fill="#d5dcf1" /><circle cx="330" cy="102" r="3" fill="#cdd6ee" /></> : <circle cx="322" cy="120" r="34" className="nc-sun" />}</g>
      <circle cx="322" cy="120" r="138" fill={`url(#${id}o)`} />
      <g className="nc-cloud" style={{ '--n': 1 } as React.CSSProperties}><path d="M214 92 h54 a11 11 0 0 0 0 -22 a16 16 0 0 0 -30 -5 a13 13 0 0 0 -22 7 a10 10 0 0 0 -2 20z" className="nc-cream" opacity="0.22" /></g>
      <path d="M-400 260 L20 226 L90 190 L120 200 l60 -44 l34 24 l50 -52 l46 44 l28 -22 l62 50 V460 H-400z" className="nc-tone-b" opacity="0.55" />
      <path d="M-400 262 Q40 250 150 226 q60 -40 120 -20 t140 -24 V460 H-400z" className="nc-tone-a" opacity="0.7" />
      <g className="nc-way">
        <path d="M212 158 Q262 44 388 56" className="nc-route" />
        <g transform={`translate(${x} ${y}) rotate(${turn})`}>
          <g className="nc-plane"><path d="M17 0 c0 -2.200 -3 -3.400 -6 -3.400 h-6 l-8 -12 h-4 l3.500 12 h-7 l-3.500 -4.600 h-3 l2 8 l-2 8 h3 l3.500 -4.600 h7 l-3.500 12 h4 l8 -12 h6 c3 0 6 -1.200 6 -3.400z" fill="#fff" /></g>
        </g>
      </g>
      <g className="nc-cloud" style={{ '--n': 2 } as React.CSSProperties}><path d="M306 212 h70 a14 14 0 0 0 0 -28 a20 20 0 0 0 -38 -6 a16 16 0 0 0 -28 9 a12 12 0 0 0 -4 25z" className="nc-cream" opacity="0.34" /></g>
    </>
  );
};

const Anniversary: React.FC<{ id: string }> = ({ id }) => (
  <>
    <defs>
      <linearGradient id={`${id}g`} x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#fbe9c4" /><stop offset="0.35" stopColor="#c99a4e" /><stop offset="0.6" stopColor="#f6dba6" /><stop offset="1" stopColor="#8d6328" />
      </linearGradient>
      <clipPath id={`${id}c`}><rect x="300" y="70" width="60" height="58" /></clipPath>
    </defs>
    <circle cx="308" cy="124" r="168" fill={`url(#${id}o)`} />
    <g className="nc-obj"><g fill="none" strokeWidth="10" stroke={`url(#${id}g)`} className="nc-rings">
      <circle cx="282" cy="132" r="46" />
      <circle cx="336" cy="116" r="46" />
      {/* the first passes over the second above */}
      <circle cx="282" cy="132" r="46" clipPath={`url(#${id}c)`} />
    </g>
    <g className="nc-spark"><path d="M352 58 q2 14 14 16 q-12 2 -14 16 q-2 -14 -14 -16 q12 -2 14 -16z" fill="#fff3d6" /></g>
    <g className="nc-spark" style={{ '--n': 2 } as React.CSSProperties}><path d="M238 82 q1.300 9 9 10.200 q-7.700 1.300 -9 10.200 q-1.300 -9 -9 -10.200 q7.700 -1.300 9 -10.200z" fill="#fff3d6" /></g></g>
  </>
);

const Personal: React.FC<{ at: number; id: string }> = ({ at, id }) => {
  const a = Math.PI * (1 - at * 0.5);
  return (
    <g className="nc-obj">
      {[150, 118, 86].map((r, i) => <circle key={r} cx="318" cy="214" r={r} className="nc-orbit" opacity={0.16 + i * 0.1} />)}
      <path d={`M200 214 A118 118 0 0 1 ${318 + 118 * Math.cos(a)} ${214 - 118 * Math.sin(a)}`} className="nc-done" />
      <g transform={`translate(${318 + 118 * Math.cos(a)} ${214 - 118 * Math.sin(a)})`}>
        <circle r="46" fill={`url(#${id}h)`} className="nc-pulse" /><circle r="12" className="nc-sun" />
      </g>
      {/* The ground comes in from the left, where the words are: its line went through the hours. */}
      <rect x="120" y="214" width="300" height="280" fill={`url(#${id}e)`} />
      <rect x="120" y="213.300" width="300" height="1.400" fill={`url(#${id}l)`} />
    </g>
  );
};

/** Without 3D: books, a clock on them, a pencil. */
const School: React.FC = () => (
  <g className="nc-obj">
    <ellipse cx="308" cy="226" rx="92" ry="7" className="nc-shade" />
    {[[232, 196, 150, 'a'], [242, 168, 132, 'b'], [236, 142, 138, 'c']].map(([x, y, w, k]) => (
      <g key={k}><rect x={x} y={y} width={w} height="26" rx="5" className={`nc-tone-${k}`} /><rect x={Number(x) + Number(w) - 14} y={Number(y) + 4} width="14" height="18" fill="#f3e8d2" /><rect x={Number(x) + 14} y={y} width="5" height="26" fill="#fff" opacity="0.3" /></g>
    ))}
    <circle cx="304" cy="100" r="38" className="nc-cream" /><circle cx="304" cy="100" r="38" fill="none" stroke="var(--ta)" strokeWidth="6" />
    <path d="M304 76 V100 L320 110" fill="none" stroke="#23384a" strokeWidth="4.500" strokeLinecap="round" strokeLinejoin="round" />
  </g>
);

/** Without 3D: the ship on its way, as far as the wait has got. */
const Voyage: React.FC<{ at: number; id: string }> = ({ at, id }) => (
  <>
    <circle cx="330" cy="90" r="120" fill={`url(#${id}o)`} /><circle cx="336" cy="82" r="24" className="nc-sun" />
    <path d="M330 176 q22 -46 44 -24 q16 -10 30 24z" className="nc-tone-c" opacity="0.8" />
    <path d="M-400 176 h900 v200 h-900z" className="nc-tone-b" />
    <g transform={`translate(${-60 + at * 74} 0)`}><g className="nc-plane">
      <path d="M212 168 h92 l-14 28 h-66z" fill="#8a4f28" /><path d="M212 168 h92 l-3 7 h-86z" fill="#12616a" />
      <path d="M256 166 V84 M286 166 V104" stroke="#5b3418" strokeWidth="3.500" /><path d="M226 156 q22 -30 28 -66 q26 26 24 66z" fill="#f8efdc" /><path d="M270 156 q14 -22 17 -48 q18 20 17 48z" fill="#efe0c2" /><path d="M256 84 l20 5 l-20 7z" fill="#e2793a" />
    </g></g>
    <path d="M-400 190 q12 -7 25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 t25 0 V400 H-400z" className="nc-tone-a" opacity="0.75" />
  </>
);

/** The scenes that exist in 3D. */
export const worldOf = (c: Pick<Count, 'look' | 'category' | 'image'>): Extract<ToolId, 'voyage' | 'hourglass'> | null => (c.image ? null : c.look === 'voyage' ? 'voyage' : c.category === 'school' ? 'hourglass' : null);

/** A card in the list: one picture of the 3D scene, made when the card is first seen. */
const Shot: React.FC<{ id: 'voyage' | 'hourglass'; at: number; mid?: boolean; children: React.ReactNode }> = ({ id, at, mid, children }) => {
  const box = useRef<HTMLDivElement>(null);
  const [url, setUrl] = useState<string | null>(null);
  const part = Math.round(at * 25) / 25;
  useEffect(() => {
    const el = box.current;
    if (!el || !shotWorks()) return undefined;
    let gone = false;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      // A small one is drawn larger, in its own proportions: at another shape its sides were cut.
      const k = Math.max(1, 240 / el.clientWidth), w = Math.max(240, Math.round((el.clientWidth * k) / 40) * 40), h = Math.max(100, Math.round((el.clientHeight * k) / 20) * 20);
      shotOf(id, { part, here: at >= 1, mid }, w, h, `${part}:${id === 'voyage' ? new Date().getHours() : ''}${mid ? ':mid' : ''}`).then((u) => !gone && setUrl(u), () => undefined);
    });
    io.observe(el);
    return () => {
      gone = true;
      io.disconnect();
    };
  }, [id, part, at >= 1, mid]);
  return <div ref={box} className="nc-shot">{url ? <img className="nc-back" src={url} alt="" draggable={false} /> : children}</div>;
};

const Custom: React.FC = () => (
  <g className="nc-waves">
    <path d="M-120 300 C140 120 240 220 400 60 V460z" className="nc-tone-b" opacity="0.5" />
    <path d="M-40 320 C200 160 280 240 400 112 V460z" className="nc-tone-a" opacity="0.6" />
    <path d="M90 330 C250 190 330 250 400 172 V460z" className="nc-tone-c" opacity="0.75" />
  </g>
);

/**
 * `live`: a scene in 3D moves; `near`, only while the pointer is on its card. Otherwise it is one picture of it, which
 * costs nothing. It looks for the pointer by itself: told by the page, every card was drawn again. `mid`: words above and below it (a widget).
 */
export const Scene: React.FC<{ c: Look; dir: string; large?: boolean; live?: boolean | 'near'; mid?: boolean }> = ({ c, dir, large, live: when, mid }) => {
  const box = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const watch = when === 'near' && worldOf(c) !== null;
  useEffect(() => {
    const card = box.current?.closest<HTMLElement>('[data-hand]');
    if (!card || !watch) return undefined;
    const enter = (e: PointerEvent) => e.pointerType === 'mouse' && setNear(true);
    const leave = () => setNear(false);
    card.addEventListener('pointerenter', enter);
    card.addEventListener('pointerleave', leave);
    return () => {
      card.removeEventListener('pointerenter', enter);
      card.removeEventListener('pointerleave', leave);
    };
  }, [watch]);
  const live = when === 'near' ? watch && near : when;
  const id = useId().replace(/[^a-z0-9]/gi, '');
  const own = pictureOf(dir, c.image);
  const film = c.category === 'movie' ? c.film : null;
  const back = c.look === 'voyage' && !own ? null : own ?? pictureOf(dir, film?.backdrop ?? film?.poster);
  const poster = pictureOf(dir, film?.poster);
  const at = partOf(c);
  const world = worldOf(c);
  const here = at >= 1, part = Math.round(at * 500) / 500;
  const wait = useMemo(() => ({ part, here }), [part, here]);
  const flat = (svg: React.ReactNode) => (!world ? svg : large && live ? <Tool3D id={world} data={wait} className="nc-world"><Shot id={world} at={at} mid={mid}>{svg}</Shot></Tool3D> : <Shot id={world} at={at} mid={mid}>{svg}</Shot>);
  const gone = (e: React.SyntheticEvent<HTMLImageElement>) => (e.currentTarget.style.display = 'none');
  return (
    <div ref={box} className="nc-scene" data-photo={Boolean(back)} data-large={large} data-world={(!back && world) || undefined} data-night={(!back && !world && c.category === 'travel' && isNight()) || undefined} aria-hidden="true">
      {!back && flat(
        <svg viewBox="0 0 400 240" preserveAspectRatio="xMaxYMax slice">
          <defs>
            <radialGradient id={`${id}h`}><stop offset="0" stopColor="var(--sun)" stopOpacity="0.62" /><stop offset="0.45" stopColor="var(--sun)" stopOpacity="0.2" /><stop offset="1" stopColor="var(--sun)" stopOpacity="0" /></radialGradient>
            <radialGradient id={`${id}o`}><stop offset="0" stopColor="var(--glow)" /><stop offset="0.5" stopColor="var(--glow)" stopOpacity="0.5" /><stop offset="1" stopColor="var(--glow)" stopOpacity="0" /></radialGradient>
            <linearGradient id={`${id}b`} x1="1" x2="0"><stop offset="0" stopColor="#e2e8ff" stopOpacity="0.13" /><stop offset="1" stopColor="#e2e8ff" stopOpacity="0" /></linearGradient>
            <linearGradient id={`${id}e`}><stop offset="0" stopColor="var(--tb)" stopOpacity="0" /><stop offset="0.42" stopColor="var(--tb)" stopOpacity="0.72" /></linearGradient>
            <linearGradient id={`${id}l`}><stop offset="0" stopColor="#fff" stopOpacity="0" /><stop offset="0.42" stopColor="#fff" stopOpacity="0.4" /></linearGradient>
            <linearGradient id={`${id}s`}><stop offset="0" stopColor="#fff" stopOpacity="0.12" /><stop offset="0.4" stopColor="#fff" stopOpacity="0" /><stop offset="1" stopColor="#1a0512" stopOpacity="0.3" /></linearGradient>
          </defs>
          {c.look === 'voyage' ? <Voyage at={at} id={id} /> : c.category === 'school' ? <School /> : c.category === 'birthday' ? <Birthday id={id} /> : c.category === 'movie' ? <Movie id={id} /> : c.category === 'travel' ? <Travel at={at} id={id} /> : c.category === 'anniversary' ? <Anniversary id={id} /> : c.category === 'personal' ? <Personal at={at} id={id} /> : <Custom />}
        </svg>
      )}
      {back && <img className="nc-back" src={back} alt="" draggable={false} onError={gone} />}
      {!own && poster && c.look !== 'voyage' && <img className="nc-poster" src={poster} alt="" draggable={false} onError={gone} />}
    </div>
  );
};
