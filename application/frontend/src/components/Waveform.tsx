/** The sound itself, drawn: loud and quiet as they are in the file. Above the line of the player. */
import React, { useEffect, useState } from 'react';

const BARS = 64;
const MOST_BYTES = 80e6;

/** The loudest point of each piece, read from the whole file at a low rate. */
async function peaks(src: string, stop: AbortSignal): Promise<number[] | null> {
  const r = await fetch(src, { signal: stop });
  if (!r.ok || Number(r.headers.get('content-length') ?? 0) > MOST_BYTES) return null;
  const sound = await new OfflineAudioContext(1, 1, 8000).decodeAudioData(await r.arrayBuffer());
  const d = sound.getChannelData(0), step = Math.max(1, Math.floor(d.length / BARS));
  const out = Array.from({ length: BARS }, (_, i) => {
    let sum = 0, n = 0;
    for (let k = i * step; k < Math.min(d.length, (i + 1) * step); k += 4) {
      sum += d[k] * d[k];
      n += 1;
    }
    return Math.sqrt(sum / Math.max(1, n));
  });
  const top = Math.max(...out);
  return top > 1e-4 ? out.map((v) => Math.max(0.05, (v / top) ** 0.8)) : null;
}

export const Waveform: React.FC<{ src: string; /** 0..1 */ at: number; onReady?: (on: boolean) => void }> = ({ src, at, onReady }) => {
  const [bars, setBars] = useState<number[] | null>(null);
  useEffect(() => {
    const stop = new AbortController();
    setBars(null);
    peaks(src, stop.signal)
      .then((b) => {
        if (stop.signal.aborted) return;
        setBars(b);
        onReady?.(b !== null);
      })
      .catch(() => undefined); // no drawing: the plain line stays
    return () => stop.abort();
  }, [src]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!bars) return null;
  const path = bars.map((v, i) => `M${i * 4 + 2} ${32 - v * 29}V${32 + v * 29}`).join('');
  return (
    <span className="nx-wave" data-testid="player-waveform" style={{ ['--at' as string]: `${Math.min(1, Math.max(0, at)) * 100}%` }} aria-hidden="true">
      {[0, 1].map((k) => (
        <svg key={k} viewBox={`0 0 ${BARS * 4} 64`} preserveAspectRatio="none" data-past={k === 1 || undefined}>
          <path d={path} vectorEffect="non-scaling-stroke" />
        </svg>
      ))}
    </span>
  );
};
