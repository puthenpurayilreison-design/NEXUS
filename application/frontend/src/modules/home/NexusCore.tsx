import React, { lazy, Suspense, useState } from 'react';
import type { AppSettings, SystemSpecs } from '../../types/nexus';
import { useLaSettings } from '../../livingArt/laSettings';
import { AnimatedNumber, useElementSize } from '../../components/motionKit';
import { Quiet } from '../../components/GlassUI';
import type { Metric, MetricId } from './model';
import { uptime } from './model';
import { LANG } from '../../utils/lang';

let time: Intl.DateTimeFormat | null = null, day: Intl.DateTimeFormat | null = null; // made with the first clock, not with the app

/** The art is the heaviest thing on Home and the last to be seen: it comes in after the page is on the screen. */
const LivingArtStage = lazy(() => import('../../livingArt/LivingArtStage').then((m) => ({ default: m.LivingArtStage })));
/** Its place, of the same size, so that nothing moves when it comes. */
const ArtPlace: React.FC = () => {
  const [la] = useLaSettings();
  return <section className="la-compact" aria-hidden="true"><div className={`la-artwork la-art-${la.size === 'small' ? 'sm' : la.size === 'large' ? 'lg' : 'md'}`} /><div className="la-caption"><span className="la-caption-dot" /><span className="la-caption-scene">&nbsp;</span></div></section>;
};

const STROKE = 5;
const GAP = 5;
const AIR = 9;

/**
 * The heart of Home: the living artwork with this computer's four loads around
 * it. The art itself stays as it is, round and without a frame; the rings use
 * the empty space outside and carry the same colours as the tiles and the
 * chart. Pointing at one brings the same resource forward everywhere.
 */
export const NexusCore: React.FC<{
  metrics: Metric[];
  settings: AppSettings;
  artOn: boolean;
  specs: SystemSpecs;
  focus: MetricId | null;
  onPoint: (id: MetricId | null) => void;
  onPick: (id: MetricId) => void;
}> = ({ metrics, settings, artOn, specs, focus, onPoint, onPick }) => {
  const [ref, art] = useElementSize<HTMLDivElement>();
  const [over, setOver] = useState<MetricId | null>(null);
  const shownId = over ?? focus;
  const shown = metrics.find((m) => m.id === shownId) ?? null;

  const rim = AIR + metrics.length * STROKE + (metrics.length - 1) * GAP;
  const inner = art.width || 236;
  const size = inner + rim * 2;
  const mid = size / 2;

  const point = (id: MetricId | null) => {
    setOver(id);
    onPoint(id);
  };

  return (
    <div className="home-core" data-testid="home-core">
      <div className="home-core-stage" style={{ padding: rim }}>
        {size > 60 && (
          <svg
            className="home-core-rings"
            width={size}
            height={size}
            viewBox={`0 0 ${size} ${size}`}
            data-active={shownId !== null}
            role="img"
            aria-label={metrics
              .map((m) => `${m.label} ${m.value === null ? 'no reading' : `${Math.round(m.value)}%`}`)
              .join(', ')}
            onPointerLeave={() => point(null)}
          >
            {metrics.map((m, i) => {
              // Outermost first: the processor gets the longest arc.
              const r = mid - STROKE / 2 - i * (STROKE + GAP) - 1;
              const len = 2 * Math.PI * r;
              const pct = m.value === null ? 0 : Math.min(100, Math.max(0, m.value));
              return (
                <g
                  key={m.id}
                  className="home-core-ring"
                  data-front={shownId === null || shownId === m.id}
                  onPointerEnter={() => point(m.id)}
                  onClick={() => onPick(m.id)}
                >
                  <circle cx={mid} cy={mid} r={r} fill="none" stroke={m.color} strokeWidth={STROKE} className="home-core-track" />
                  {m.value !== null && (
                    <circle
                      className="home-core-arc"
                      cx={mid}
                      cy={mid}
                      r={r}
                      fill="none"
                      stroke={m.color}
                      strokeWidth={STROKE}
                      strokeLinecap="round"
                      strokeDasharray={len}
                      strokeDashoffset={len * (1 - Math.max(pct, 0.6) / 100)}
                      transform={`rotate(-90 ${mid} ${mid})`}
                    />
                  )}
                  {/* A wider invisible band makes a 5 px ring easy to hit. */}
                  <circle cx={mid} cy={mid} r={r} fill="none" stroke="transparent" strokeWidth={STROKE + GAP} pointerEvents="stroke" />
                </g>
              );
            })}
          </svg>
        )}
        <div ref={ref} className="home-core-art">
          {artOn ? (
            <Quiet instead={<ArtPlace />}><Suspense fallback={<ArtPlace />}><LivingArtStage settings={settings} /></Suspense></Quiet>
          ) : (
            <div className="home-core-number" aria-hidden="true">
              <AnimatedNumber
                value={(shown ?? metrics[0])?.value ?? null}
                format={(v) => `${Math.round(v)}%`}
                className="home-core-big"
              />
              <span>{(shown ?? metrics[0])?.label}</span>
            </div>
          )}
        </div>
      </div>

      <Clock />
      <div className="home-core-read">
        {over && shown ? (
          <>
            <strong>
              {shown.label} {shown.value === null ? '' : `${Math.round(shown.value)}%`}
            </strong>
            <span>{shown.note}</span>
          </>
        ) : (
          <>
            <strong title={specs.hostname}>{specs.hostname}</strong>
            <span title={specs.kernel_version}>
              {specs.long_os_version}, on for {uptime(specs.uptime_secs)}
            </span>
          </>
        )}
      </div>
    </div>
  );
};

/** The time and the date under the art, like the clock of a Mac widget. Changes once a minute. */
const Clock: React.FC = () => {
  const [now, setNow] = React.useState(() => new Date());
  React.useEffect(() => {
    let timer = 0;
    const next = () => {
      const d = new Date();
      setNow(d);
      timer = window.setTimeout(next, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 50);
    };
    timer = window.setTimeout(next, 60_000 - (now.getSeconds() * 1000 + now.getMilliseconds()) + 50);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <time className="home-core-clock" dateTime={now.toISOString()} data-testid="home-clock">
      <b>{(time ??= new Intl.DateTimeFormat(LANG, { hour: '2-digit', minute: '2-digit' })).format(now)}</b>
      <span>{(day ??= new Intl.DateTimeFormat(LANG, { weekday: 'long', day: 'numeric', month: 'long' })).format(now)}</span>
    </time>
  );
};
