/** A map that works without a connection: coasts and borders, the towns nearest to the point, how far they are. The streets
 *  come from OpenStreetMap and only when you say yes, because whoever draws them learns the point. */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LocateFixed, Minus, Plus } from 'lucide-react';
import { nexusRpc } from '../../api/client';
import { isMotionDisabled } from '../../utils/motion';
import type { Town } from './table';
import { latOf, loadWorld, SIDE, xOf, yOf, type World } from './worldShapes';

export interface MapPoint { id: string; lat: number; lon: number; title?: string; direction?: number | null; accuracy?: number | null }
interface View { x: number; y: number; z: number }
const LEAST = 0.4, MOST = 18;
const per = (z: number) => (256 * 2 ** z) / SIDE;
const clampView = (v: View): View => ({ x: ((v.x % SIDE) + SIDE) % SIDE, y: Math.max(0, Math.min(SIDE, v.y)), z: Math.max(LEAST, Math.min(MOST, v.z)) });
const reasonOf = (e: unknown) => (e instanceof Error ? e.message.replace(/^\w+ error: /, '') : 'The streets could not be asked for.');

const INKS = ['sea', 'land', 'edge', 'ink', 'soft', 'pin', 'paper'] as const;

export const WorldMap: React.FC<{ points: MapPoint[]; towns?: Town[]; chosen?: string | null; onChoose?: (id: string) => void; streets?: boolean; onStreetsFailed?: (why: string) => void; testId?: string; label: string }> = ({ points, towns = [], chosen, onChoose, streets = false, onStreetsFailed, testId = 'sx-map', label }) => {
  const box = useRef<HTMLDivElement>(null), canvas = useRef<HTMLCanvasElement>(null), tiles = useRef<HTMLCanvasElement>(null), inks = useRef<HTMLSpanElement>(null);
  const world = useRef<World | null>(null), view = useRef<View>({ x: SIDE / 2, y: SIDE * 0.4, z: 1 }), asked = useRef(0), glide = useRef(0);
  const pieces = useRef(new Map<string, HTMLImageElement | 'asked' | 'none'>()), missing = useRef(0);
  const [near, setNear] = useState(1), [failed, setFailed] = useState(false);
  const live = useRef({ points, towns, chosen, streets });
  live.current = { points, towns, chosen, streets };

  /** Where to look so that everything is seen. */
  const home = useMemo<View>(() => {
    if (!points.length) return { x: SIDE / 2, y: SIDE * 0.42, z: 1.2 };
    const xs = points.map((p) => xOf(p.lon)), ys = points.map((p) => yOf(p.lat));
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const wide = Math.max((x1 - x0) / 420, (y1 - y0) / 200);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, z: wide > 0.00001 ? Math.max(LEAST, Math.min(9, Math.log2(SIDE / 256 / wide))) : 7.6 };
  }, [points]);

  const draw = useCallback(() => {
    asked.current = 0;
    const c = canvas.current, b = box.current;
    if (!c || !b || !b.clientWidth) return;
    const w = b.clientWidth, h = b.clientHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    for (const el of [c, tiles.current]) {
      if (el && (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr))) {
        el.width = Math.round(w * dpr);
        el.height = Math.round(h * dpr);
      }
    }
    const g = c.getContext('2d');
    if (!g) return;
    const ink = Object.fromEntries(INKS.map((k, i) => [k, getComputedStyle(inks.current!.children[i]).color])) as Record<(typeof INKS)[number], string>;
    const { x, y, z } = view.current, k = per(z), { points: ps, towns: ts, chosen: on, streets: st } = live.current;
    const left = x - w / 2 / k, top = y - h / 2 / k, right = left + w / k, low = top + h / k;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (st) g.clearRect(0, 0, w, h);
    else {
      g.fillStyle = ink.sea;
      g.fillRect(0, 0, w, h);
    }
    const lands = world.current?.lands;
    if (!st && lands) {
      for (const turn of [-SIDE, 0, SIDE]) {
        if (turn + SIDE < left || turn > right) continue;
        g.setTransform(dpr * k, 0, 0, dpr * k, dpr * (turn - left) * k, -dpr * top * k);
        g.lineWidth = 0.7 / k;
        g.lineJoin = 'round';
        g.fillStyle = ink.land;
        g.strokeStyle = ink.edge;
        for (const l of lands) {
          if (l.box[2] + turn < left || l.box[0] + turn > right || l.box[3] < top || l.box[1] > low) continue;
          g.fill(l.shape, 'evenodd');
          g.stroke(l.shape);
        }
      }
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    const at = (lon: number, lat: number): [number, number] => {
      let px = xOf(lon);
      if (px < left - SIDE / 2) px += SIDE;
      if (px > right + SIDE / 2) px -= SIDE;
      return [(px - left) * k, (yOf(lat) - top) * k];
    };
    // Names lie where there is room: a name on another one says nothing.
    const taken: [number, number, number, number][] = ps.map((p) => { const [a, d] = at(p.lon, p.lat); return [a - 16, d - 34, a + 16, d + 8]; });
    const room = (r: [number, number, number, number]) => taken.every((t) => r[2] < t[0] || r[0] > t[2] || r[3] < t[1] || r[1] > t[3]);
    const face = getComputedStyle(b).fontFamily;
    const write = (text: string, px: number, py: number, size: number, weight: number, colour: string, place: CanvasTextAlign) => {
      g.font = `${weight} ${size}px ${face}`;
      g.textAlign = place;
      g.textBaseline = 'middle';
      const tw = g.measureText(text).width, r: [number, number, number, number] = [place === 'center' ? px - tw / 2 - 3 : px - 3, py - size / 2 - 2, place === 'center' ? px + tw / 2 + 3 : px + tw + 3, py + size / 2 + 2];
      if (r[0] < 0 || r[2] > w || r[1] < 0 || r[3] > h || !room(r)) return false;
      taken.push(r);
      g.lineWidth = 3;
      g.strokeStyle = st ? ink.paper : ink.land;
      g.lineJoin = 'round';
      g.strokeText(text, px, py);
      g.fillStyle = colour;
      g.fillText(text, px, py);
      return true;
    };
    /** Beside the dot, on the other side, or under it: wherever there is room. */
    const town = (name: string, px: number, py: number, near: boolean) => {
      if (px < -4 || py < -4 || px > w + 4 || py > h + 4) return;
      const size = near ? 12 : 11.5, weight = near ? 600 : 500;
      g.font = `${weight} ${size}px ${face}`;
      const long = g.measureText(name).width;
      // The dot of one town never lies on the name of another.
      const dot: [number, number, number, number] = [px - 4, py - 4, px + 4, py + 4], pins = ps.length, hit = taken.some((t, i) => i >= pins && dot[2] > t[0] && dot[0] < t[2] && dot[3] > t[1] && dot[1] < t[3]);
      if (hit || (!write(name, px + 7, py, size, weight, ink.ink, 'left') && !write(name, px - 7 - long, py, size, weight, ink.ink, 'left') && !write(name, px - long / 2, py + 14, size, weight, ink.ink, 'left'))) return;
      taken.push(dot);
      g.beginPath();
      g.arc(px, py, near ? 2.8 : 2.2, 0, 7);
      g.fillStyle = ink.ink;
      g.fill();
    };
    if (!st) {
      if (z >= 6) for (const t of ts) town(t.name, ...at(t.lon, t.lat), true);
      const names = new Set(ts.map((t) => t.name));
      for (const c of world.current?.cities ?? []) {
        if (c.from > z) break;
        if (names.has(c.name)) continue;
        for (const turn of [-SIDE, 0, SIDE]) {
          const px = (c.x + turn - left) * k, py = (c.y - top) * k;
          if (px > 0 && px < w && py > 0 && py < h) town(c.name, px, py, false);
        }
      }
      if (lands && z > 1.6 && z < 6.6) {
        for (const l of lands) {
          const bw = (l.box[2] - l.box[0]) * k, px = ((l.box[0] + l.box[2]) / 2 - left) * k, py = ((l.box[1] + l.box[3]) / 2 - top) * k;
          if (bw > 46 && bw < 1400 && px > 0 && px < w) write(l.name, px, py, 11, 500, ink.soft, 'center');
        }
      }
    }
    // Many photos of one place are one pin with a number.
    const groups: { x: number; y: number; n: number; p: MapPoint }[] = [];
    for (const p of ps) {
      const [px, py] = at(p.lon, p.lat), same = groups.find((q) => Math.hypot(q.x - px, q.y - py) < 30);
      if (same) {
        same.n += 1;
        if (p.id === on) same.p = p;
      } else groups.push({ x: px, y: py, n: 1, p });
    }
    for (const q of groups) {
      if (q.x < -40 || q.y < -40 || q.x > w + 40 || q.y > h + 60) continue;
      const metre = (k * SIDE) / (40075016 * Math.cos((q.p.lat * Math.PI) / 180)), r = (q.p.accuracy ?? 0) * metre;
      if (q.n === 1 && r > 9 && r < 4000) {
        g.beginPath();
        g.arc(q.x, q.y, r, 0, 7);
        g.globalAlpha = 0.14;
        g.fillStyle = ink.pin;
        g.fill();
        g.globalAlpha = 1;
      }
      if (q.n === 1 && q.p.direction !== null && q.p.direction !== undefined) {
        const a = ((q.p.direction - 90) * Math.PI) / 180;
        g.beginPath();
        g.moveTo(q.x, q.y);
        g.arc(q.x, q.y, 46, a - 0.42, a + 0.42);
        g.closePath();
        g.globalAlpha = 0.24;
        g.fillStyle = ink.pin;
        g.fill();
        g.globalAlpha = 1;
      }
      g.beginPath();
      g.arc(q.x, q.y - 19, 11, Math.PI * 0.82, Math.PI * 2.18);
      g.lineTo(q.x, q.y);
      g.closePath();
      g.fillStyle = ink.pin;
      g.shadowColor = 'rgba(0,0,0,.35)';
      g.shadowBlur = 6;
      g.shadowOffsetY = 2;
      g.fill();
      g.shadowColor = 'transparent';
      g.lineWidth = q.p.id === on && ps.length > 1 ? 3 : 1.5;
      g.strokeStyle = '#fff';
      g.stroke();
      g.fillStyle = '#fff';
      if (q.n > 1) {
        g.font = `700 11px ${face}`;
        g.textAlign = 'center';
        g.textBaseline = 'middle';
        g.fillText(q.n > 99 ? '99+' : String(q.n), q.x, q.y - 19);
      } else {
        g.beginPath();
        g.arc(q.x, q.y - 19, 4, 0, 7);
        g.fill();
      }
    }
    // How far a finger's breadth is.
    const metres = 40075016 * Math.cos((latOf(y) * Math.PI) / 180) / (k * SIDE), most = 90 * metres, nice = 10 ** Math.floor(Math.log10(most)), step = [5, 2, 1].find((s) => s * nice <= most)! * nice;
    const long = step / metres;
    g.fillStyle = st ? '#1d1d1f' : ink.ink;
    g.globalAlpha = 0.72;
    g.fillRect(12, h - 14, long, 2);
    g.fillRect(12, h - 18, 1.5, 6);
    g.fillRect(12 + long - 1.5, h - 18, 1.5, 6);
    g.globalAlpha = 1;
    write(step >= 1000 ? `${step / 1000} km` : `${step} m`, 12 + long + 8, h - 14, 11, 500, st ? '#1d1d1f' : ink.ink, 'left');

    const under = tiles.current?.getContext('2d');
    if (st && under) {
      const tz = Math.max(0, Math.min(19, Math.round(z))), n = 2 ** tz, side = (SIDE / n) * k;
      under.setTransform(dpr, 0, 0, dpr, 0, 0);
      under.fillStyle = '#e9e7e2';
      under.fillRect(0, 0, w, h);
      for (let j = Math.max(0, Math.floor((top / SIDE) * n)); j <= Math.min(n - 1, Math.floor((low / SIDE) * n)); j += 1) {
        for (let i = Math.floor((left / SIDE) * n); i <= Math.floor((right / SIDE) * n); i += 1) {
          const key = `${tz}/${((i % n) + n) % n}/${j}`, has = pieces.current.get(key);
          const dx = ((i * SIDE) / n - left) * k, dy = ((j * SIDE) / n - top) * k;
          if (has instanceof HTMLImageElement) under.drawImage(has, dx, dy, side + 0.6, side + 0.6);
          else if (!has) {
            pieces.current.set(key, 'asked');
            const [pz, px, py] = key.split('/').map(Number);
            nexusRpc<{ url: string }>('inspect_tile', { z: pz, x: px, y: py, agreed: true })
              .then((r) => {
                const im = new Image();
                im.onload = () => {
                  pieces.current.set(key, im);
                  missing.current = 0;
                  again();
                };
                im.src = r.url;
              })
              .catch((e: unknown) => {
                pieces.current.set(key, 'none');
                missing.current += 1;
                if (missing.current === 3) onStreetsFailed?.(reasonOf(e));
              });
          }
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const again = useCallback(() => {
    if (!asked.current) asked.current = requestAnimationFrame(draw);
  }, [draw]);
  const look = useCallback((v: View) => {
    view.current = clampView(v);
    setNear(Math.round(view.current.z * 10) / 10);
    again();
  }, [again]);
  /** Goes there as a camera does: it rises, moves and comes down. */
  const go = useCallback((to: View, from?: View) => {
    cancelAnimationFrame(glide.current);
    if (isMotionDisabled()) {
      look(to);
      return;
    }
    const a = clampView(from ?? view.current), t0 = performance.now(), ms = 900;
    const step = (now: number) => {
      const t = Math.min(1, (now - t0) / ms), e = 1 - (1 - t) ** 4;
      look({ x: a.x + (to.x - a.x) * e, y: a.y + (to.y - a.y) * e, z: a.z + (to.z - a.z) * e });
      if (t < 1) glide.current = requestAnimationFrame(step);
    };
    glide.current = requestAnimationFrame(step);
  }, [look]);

  useEffect(() => {
    let on = true;
    loadWorld().then((l) => {
      if (!on) return;
      world.current = l;
      again();
    }).catch(() => on && setFailed(true));
    return () => {
      on = false;
      cancelAnimationFrame(asked.current);
      cancelAnimationFrame(glide.current);
      asked.current = 0;
    };
  }, [again]);
  const seen = useRef('');
  useEffect(() => {
    const k = points.map((p) => `${p.lat},${p.lon}`).join(' ');
    if (k === seen.current) return;
    seen.current = k;
    go(home, points.length ? { ...home, z: Math.max(LEAST, home.z - 2.4) } : home);
  }, [points, home, go]);
  useEffect(() => again(), [again, towns, chosen, streets]);
  useEffect(() => {
    const b = box.current;
    if (!b) return undefined;
    const r = new ResizeObserver(again), m = new MutationObserver(again);
    r.observe(b);
    m.observe(document.documentElement, { attributes: true, attributeFilter: ['data-nexus-theme', 'data-theme', 'class'] });
    // Not passive: the wheel moves the map, not the page.
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey && document.activeElement !== b && !b.contains(document.activeElement)) return;
      e.preventDefault();
      cancelAnimationFrame(glide.current);
      zoomAt(e.clientX, e.clientY, -e.deltaY * (e.deltaMode ? 0.06 : 0.0022));
    };
    b.addEventListener('wheel', wheel, { passive: false });
    return () => {
      r.disconnect();
      m.disconnect();
      b.removeEventListener('wheel', wheel);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [again]);

  const zoomAt = (cx: number, cy: number, by: number) => {
    const r = box.current!.getBoundingClientRect(), v = view.current, px = cx - r.left - r.width / 2, py = cy - r.top - r.height / 2;
    const z = Math.max(LEAST, Math.min(MOST, v.z + by)), a = per(v.z), b = per(z);
    look({ x: v.x + px / a - px / b, y: v.y + py / a - py / b, z });
  };
  const hands = useRef(new Map<number, { x: number; y: number }>()), moved = useRef(0);
  const down = (e: React.PointerEvent) => {
    if ((e.target as HTMLElement).closest('button')) return;
    cancelAnimationFrame(glide.current);
    hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    box.current?.setPointerCapture(e.pointerId);
    moved.current = 0;
  };
  const move = (e: React.PointerEvent) => {
    const h = hands.current.get(e.pointerId);
    if (!h) return;
    const others = [...hands.current].filter(([id]) => id !== e.pointerId).map(([, p]) => p), k = per(view.current.z);
    if (others.length) {
      // Two fingers: closer and further.
      const o = others[0], was = Math.hypot(h.x - o.x, h.y - o.y), is = Math.hypot(e.clientX - o.x, e.clientY - o.y);
      if (was > 10 && is > 10) zoomAt((e.clientX + o.x) / 2, (e.clientY + o.y) / 2, Math.log2(is / was));
    } else look({ ...view.current, x: view.current.x - (e.clientX - h.x) / k, y: view.current.y - (e.clientY - h.y) / k });
    moved.current += Math.abs(e.clientX - h.x) + Math.abs(e.clientY - h.y);
    hands.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
  };
  const up = (e: React.PointerEvent) => {
    if (!hands.current.delete(e.pointerId) || moved.current > 6 || !onChoose) return;
    const r = box.current!.getBoundingClientRect(), v = view.current, k = per(v.z);
    let best: { id: string; d: number } | null = null;
    for (const p of points) {
      const px = (xOf(p.lon) - v.x) * k + r.width / 2, py = (yOf(p.lat) - v.y) * k + r.height / 2 - 14, d = Math.hypot(e.clientX - r.left - px, e.clientY - r.top - py);
      if (d < 24 && (!best || d < best.d)) best = { id: p.id, d };
    }
    if (best) onChoose(best.id);
  };
  const key = (e: React.KeyboardEvent) => {
    const v = view.current, k = per(v.z), by = 60 / k;
    const to: Record<string, () => void> = {
      ArrowLeft: () => look({ ...v, x: v.x - by }), ArrowRight: () => look({ ...v, x: v.x + by }), ArrowUp: () => look({ ...v, y: v.y - by }), ArrowDown: () => look({ ...v, y: v.y + by }),
      '+': () => go({ ...v, z: v.z + 1 }), '=': () => go({ ...v, z: v.z + 1 }), '-': () => go({ ...v, z: v.z - 1 }), Home: () => go(home),
    };
    if (e.target === box.current && to[e.key]) {
      e.preventDefault();
      to[e.key]();
    }
  };
  return (
    <div className="sm" ref={box} tabIndex={0} role="application" aria-label={`${label}. The arrows move the map, plus and minus change how close it is.`} data-testid={testId} data-streets={streets || undefined} data-near={near} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onKeyDown={key} onDoubleClick={(e) => !(e.target as HTMLElement).closest('button') && zoomAt(e.clientX, e.clientY, 1)}>
      <canvas ref={tiles} className="sm-tiles" hidden={!streets} aria-hidden="true" />
      <canvas ref={canvas} aria-hidden="true" />
      <span ref={inks} className="sm-inks" aria-hidden="true">{INKS.map((k) => <i key={k} data-ink={k} />)}</span>
      {failed && <p className="sm-failed">The map could not be drawn. The point is right all the same.</p>}
      <div className="sm-do">
        <button type="button" aria-label="Closer" title="Closer" disabled={near >= MOST} onClick={() => go({ ...view.current, z: view.current.z + 1 })}><Plus size={16} /></button>
        <button type="button" aria-label="Further" title="Further" disabled={near <= LEAST} onClick={() => go({ ...view.current, z: view.current.z - 1 })}><Minus size={16} /></button>
        <button type="button" aria-label="Back to the point" title="Back to the point" onClick={() => go(home)}><LocateFixed size={15} /></button>
      </div>
      <small className="sm-credit">{streets ? '© OpenStreetMap contributors' : 'Natural Earth, GeoNames'}</small>
    </div>
  );
};
