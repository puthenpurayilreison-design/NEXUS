import { useCallback, useSyncExternalStore } from 'react';
import type { FullSystemSnapshot, GpuAdapterDetail } from '../types/nexus';

/**
 * Which graphics card the app talks about. Laptops have two: the card and the
 * graphics inside the processor. The engine puts the card first; a choice made
 * by hand is kept, by name, because the order can change with a driver.
 */
const KEY = 'nexus.graphics.card';
const heard = new Set<() => void>();
let chosen: string | null = (() => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
})();

function choose(model: string): void {
  if (model === chosen) return;
  chosen = model;
  try {
    localStorage.setItem(KEY, model);
  } catch {
    /* only not remembered */
  }
  heard.forEach((f) => f());
}

const listen = (f: () => void) => {
  heard.add(f);
  return () => {
    heard.delete(f);
  };
};

export const cardsOf = (s: FullSystemSnapshot | null | undefined): GpuAdapterDetail[] => s?.gpu.adapters ?? [];

const placeOf = (s: FullSystemSnapshot, model: string | null): number => Math.max(0, cardsOf(s).findIndex((c) => c.model === model));

/** The same readings, with the chosen card as "the" graphics, history included. */
function withCard(s: FullSystemSnapshot, i: number): FullSystemSnapshot {
  const c = cardsOf(s)[i];
  if (!c || i === 0) return s;
  return {
    ...s,
    gpu: {
      ...s.gpu,
      model: c.model,
      vendor: c.vendor,
      driver_version: c.driver_version,
      driver_date: c.driver_date,
      usage_pct: c.usage_pct,
      temperature_celsius: c.temperature_celsius,
      vram_total_mb: c.vram_total_mb,
      vram_used_mb: c.vram_used_mb,
    },
    history: s.history.map((h) => ({ ...h, gpu_pct: h.gpus?.[i] ?? null })),
  };
}

export function useCard<S extends FullSystemSnapshot | null | undefined>(s: S): { s: S; card: number; choose: (i: number) => void } {
  const model = useSyncExternalStore(listen, () => chosen, () => null);
  const card = s ? placeOf(s, model) : 0;
  const pick = useCallback((i: number) => {
    const c = cardsOf(s)[i];
    if (c) choose(c.model);
  }, [s]);
  return { s: (s ? withCard(s, card) : s) as S, card, choose: pick };
}
