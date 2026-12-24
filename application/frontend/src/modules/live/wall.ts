/**
 * NEXUS LIVE: the screens. Up to four channels at once, one of them with sound. They live here and not on the page: the
 * film goes on in a small window while another tool is open, and nothing is loaded again on the way back.
 */
import { useSyncExternalStore } from 'react';
import { nexusRpc } from '../../api/client';
import { island } from '../../island';
import { classifyHlsError, classifyHttpFailure, type PlayerFailure } from './failure';
import type { LiveChannel } from './types';

export const MOST = 4;
export interface ScreenState {
  id: number;
  channel: LiveChannel;
  status: 'connecting' | 'buffering' | 'playing' | 'error';
  failure: PlayerFailure | null;
  paused: boolean;
  /** Straight from the channel, or put into another form by the engine on the way. */
  way: 'plain' | 'engine';
}
export interface Wall {
  screens: ScreenState[];
  /** The one with sound. */
  loud: number;
  volume: number;
  muted: boolean;
  /** When everything goes dark by itself. */
  sleep: { until: number; span: number } | null;
  small: boolean;
}

const VOLUME = 'nexus.live.volume';
const kept = (): number => { try { const v = Number(localStorage.getItem(VOLUME) ?? 0.85); return v >= 0 && v <= 1 ? v : 0.85; } catch { return 0.85; } };
let wall: Wall = { screens: [], loud: 0, volume: kept(), muted: false, sleep: null, small: false };
const readers = new Set<() => void>();
const set = (p: Partial<Wall>) => { wall = { ...wall, ...p }; readers.forEach((r) => r()); };
export const getWall = () => wall;
export const useWall = (): Wall => useSyncExternalStore((fn) => { readers.add(fn); return () => readers.delete(fn); }, getWall);

/** Where a film is while no window shows it: in the page, so it goes on, and out of sight. */
const attic = (): HTMLElement => {
  let el = document.getElementById('live-attic');
  if (!el) {
    el = document.createElement('div');
    el.id = 'live-attic';
    el.setAttribute('aria-hidden', 'true');
    el.style.cssText = 'position:fixed;left:0;bottom:0;width:2px;height:2px;overflow:hidden;opacity:0;pointer-events:none';
    document.body.append(el);
  }
  return el;
};

class Machine {
  readonly video = document.createElement('video');
  private hls: { destroy: () => void } | null = null;
  private turn = 0;
  private wait = 0;
  private told = false;
  private mended = false;

  constructor(readonly id: number) {
    const v = this.video;
    v.playsInline = true;
    v.dataset.testid = 'live-video';
    v.dataset.screen = String(id);
    v.onplaying = () => { this.say({ paused: false, status: 'playing', failure: null }); this.counted(); };
    v.onwaiting = () => { if (this.state?.status === 'playing') this.say({ status: 'buffering' }); };
    v.onpause = () => { if (v.isConnected && !v.ended) this.say({ paused: true }); };
    v.onplay = () => this.say({ paused: false });
    v.onerror = () => { if (v.getAttribute('src')) this.broke({ kind: 'media', transient: false }); };
    attic().append(v);
  }

  private get state(): ScreenState | undefined { return wall.screens.find((s) => s.id === this.id); }
  private say(p: Partial<ScreenState>): void { set({ screens: wall.screens.map((s) => (s.id === this.id ? { ...s, ...p } : s)) }); }
  private counted(): void {
    const c = this.state?.channel;
    if (!c || this.told) return;
    this.told = true;
    void nexusRpc('live_channel_played', { id: c.id }).catch(() => undefined);
  }

  private empty(): void {
    window.clearTimeout(this.wait);
    this.hls?.destroy();
    this.hls = null;
    this.video.pause();
    this.video.removeAttribute('src');
    this.video.load();
  }

  /** A form the page cannot play is no reason to give up: the engine puts it into one it can. */
  private broke(f: PlayerFailure, attempt = 0): void {
    const s = this.state;
    if (!s) return;
    if ((f.kind === 'unsupported' || f.kind === 'media') && s.way === 'plain') {
      this.say({ way: 'engine' });
      void this.engine();
      return;
    }
    if (f.transient && attempt < 3) {
      this.say({ status: 'connecting' });
      this.wait = window.setTimeout(() => void this.play(attempt + 1), 1000 * 2 ** attempt);
      return;
    }
    this.empty();
    this.say({ status: 'error', failure: f });
  }

  private async engine(): Promise<void> {
    const turn = ++this.turn, c = this.state?.channel;
    if (!c) return;
    this.empty();
    this.say({ status: 'connecting', failure: null });
    const url = `/api/live/play?ch=${encodeURIComponent(c.id)}&t=${Date.now()}`;
    const v = this.video;
    // What the engine says when it cannot do it either is a sentence, not a film.
    v.onerror = () => {
      if (turn !== this.turn) return;
      v.onerror = null;
      void fetch(url).then(async (r) => { const said = r.ok ? '' : await r.text(); void r.body?.cancel(); if (turn === this.turn) { this.empty(); this.say({ status: 'error', failure: { kind: 'unsupported', transient: false, detail: said.slice(0, 200) || undefined } }); } }).catch(() => this.say({ status: 'error', failure: { kind: 'network', transient: true } }));
    };
    v.src = url;
    void v.play().catch(() => undefined);
  }

  async play(attempt = 0): Promise<void> {
    const s = this.state;
    if (!s) return;
    if (s.way === 'engine') { await this.engine(); return; }
    const turn = ++this.turn, v = this.video, url = `/api/live/hls?ch=${encodeURIComponent(s.channel.id)}`;
    const mine = () => turn === this.turn && Boolean(this.state);
    this.empty();
    this.mended = false;
    v.onerror = () => { if (v.getAttribute('src')) this.broke({ kind: 'media', transient: false }); };
    this.say({ status: 'connecting', failure: null });
    let kind = 'hls', type = '';
    const stop = new AbortController();
    try {
      // The engine looks at the first bytes and says honestly whether this is HLS or one long stream.
      const r = await fetch(url, { headers: { Range: 'bytes=0-255' }, signal: stop.signal });
      kind = r.headers.get('x-nexus-stream-type') ?? (r.ok ? 'hls' : 'direct');
      type = r.headers.get('content-type') ?? '';
      stop.abort(); // a raw stream would never end by itself
      if (!mine()) return;
      if (!r.ok) { this.broke(classifyHttpFailure(r.status), attempt); return; }
    } catch {
      if (mine()) this.broke({ kind: 'network', transient: true }, attempt);
      return;
    }
    if (kind !== 'hls') {
      // A whole film plays as it is. A raw stream needs the engine.
      if (!/mp4|webm|quicktime/i.test(type)) { this.say({ way: 'engine' }); await this.engine(); return; }
      v.src = url;
      void v.play().catch(() => undefined);
      return;
    }
    const Hls = (await import('hls.js')).default;
    if (!mine()) return;
    if (!Hls.isSupported()) {
      if (v.canPlayType('application/vnd.apple.mpegurl')) { v.src = url; void v.play().catch(() => undefined); }
      else this.broke({ kind: 'unsupported', transient: false });
      return;
    }
    const small = wall.screens.length > 1;
    const hls = new Hls({ maxBufferLength: small ? 12 : 30, maxMaxBufferLength: small ? 24 : 60, capLevelToPlayerSize: small, manifestLoadingTimeOut: 15_000, manifestLoadingMaxRetry: 2, fragLoadingTimeOut: 20_000 });
    this.hls = hls;
    hls.attachMedia(v);
    hls.on(Hls.Events.MEDIA_ATTACHED, () => hls.loadSource(url));
    hls.on(Hls.Events.MANIFEST_PARSED, () => { if (mine()) void v.play().catch(() => undefined); });
    hls.on(Hls.Events.ERROR, (_e, d) => {
      if (!mine() || !d.fatal) return;
      if (d.type === Hls.ErrorTypes.MEDIA_ERROR && !this.mended && !/Codec/.test(String(d.details))) {
        this.mended = true;
        hls.recoverMediaError();
        return;
      }
      const f = classifyHlsError(String(d.details), (d as { response?: { code?: number } }).response?.code);
      f.detail = String(d.details);
      this.broke(f, attempt);
    });
  }

  /** Into this place on the page, or out of sight. A film that is moved stops; it goes on where it was. */
  put(where: HTMLElement | null): void {
    const v = this.video, to = where ?? attic();
    if (v.parentElement === to) return;
    if (where === null && document.pictureInPictureElement === v) return;
    const going = !v.paused, held = v.onpause;
    v.onpause = null;
    to.append(v);
    if (going) void v.play().catch(() => undefined);
    window.setTimeout(() => { v.onpause = held; }, 60);
  }

  /** Nobody sees it: nothing is loaded until somebody does. */
  rest(): void { this.turn += 1; this.empty(); this.say({ status: 'connecting', paused: false }); }

  end(): void {
    this.turn += 1;
    if (document.pictureInPictureElement === this.video) void document.exitPictureInPicture().catch(() => undefined);
    this.empty();
    this.video.onplaying = this.video.onwaiting = this.video.onpause = this.video.onplay = this.video.onerror = null;
    this.video.remove();
  }
}

const machines = new Map<number, Machine>();
let count = 0;
export const machine = (id: number): Machine | undefined => machines.get(id);

/** Sound comes from one screen only, at the volume that is set. */
function voices(): void {
  for (const [id, m] of machines) {
    m.video.muted = wall.muted || id !== wall.loud;
    m.video.volume = wall.volume;
  }
}

function open(channel: LiveChannel): number {
  const id = ++count;
  const m = new Machine(id);
  machines.set(id, m);
  set({ screens: [...wall.screens, { id, channel, status: 'connecting', failure: null, paused: false, way: 'plain' }], loud: id });
  voices();
  void m.play();
  return id;
}

export function close(id: number): void {
  machines.get(id)?.end();
  machines.delete(id);
  const screens = wall.screens.filter((s) => s.id !== id);
  set({ screens, loud: wall.loud === id ? (screens[0]?.id ?? 0) : wall.loud, ...(screens.length ? {} : { sleep: null }) });
  voices();
  if (!screens.length) clock();
}
export const closeAll = (): void => { [...machines.keys()].forEach(close); };

/** Only this one: it takes the place of the one with sound. */
export function watch(channel: LiveChannel): void {
  const same = wall.screens.find((s) => s.channel.id === channel.id);
  if (same) { listen(same.id); if (same.status === 'error') retry(same.id); return; }
  const now = wall.screens.find((s) => s.id === wall.loud) ?? wall.screens[0];
  if (!now) { open(channel); return; }
  machines.get(now.id)?.end();
  machines.delete(now.id);
  const id = ++count, m = new Machine(id);
  machines.set(id, m);
  // In the same place on the wall: the others do not move.
  set({ screens: wall.screens.map((s) => (s.id === now.id ? { id, channel, status: 'connecting', failure: null, paused: false, way: 'plain' } : s)), loud: id });
  voices();
  void m.play();
}
/** One more beside those that play. */
export function beside(channel: LiveChannel): boolean {
  const same = wall.screens.find((s) => s.channel.id === channel.id);
  if (same) { listen(same.id); return true; }
  if (wall.screens.length >= MOST) return false;
  open(channel);
  return true;
}
export function listen(id: number): void { set({ loud: id }); voices(); }
export function retry(id: number): void { set({ screens: wall.screens.map((s) => (s.id === id ? { ...s, way: 'plain' } : s)) }); void machines.get(id)?.play(); }
export function toggle(id = wall.loud): void {
  const s = wall.screens.find((x) => x.id === id), v = machines.get(id)?.video;
  if (!s || !v || s.status === 'connecting' || s.status === 'error') return;
  if (v.paused) void v.play().catch(() => undefined); else v.pause();
}
export function setVolume(volume: number): void {
  set({ volume, muted: volume === 0 ? wall.muted : false });
  voices();
  try { localStorage.setItem(VOLUME, String(volume)); } catch { /* as long as the window */ }
}
export function setMuted(muted: boolean): void { set({ muted }); voices(); }
/** The page of the television is closed: the one with sound goes on in a small window, the others wait. */
export function setSmall(small: boolean): void {
  if (small === wall.small) return;
  set({ small });
  for (const [id, m] of machines) if (id !== wall.loud) { if (small) m.rest(); else void m.play(); }
}

/** The next or the one before in the list on the page, round and round. */
export function zap(list: LiveChannel[], by: 1 | -1): void {
  const now = wall.screens.find((s) => s.id === wall.loud);
  if (!list.length) return;
  const i = list.findIndex((c) => c.id === now?.channel.id);
  watch(list[(i + by + list.length) % list.length]);
}

/* ---- the light goes out by itself ---------------------------------------------------------------------------- */

let ticking = 0;
function clock(): void {
  window.clearInterval(ticking);
  const s = wall.sleep;
  if (!s) { island.end('live:sleep'); return; }
  island.update({ id: 'live:sleep', kind: 'timer', title: 'TV goes off', until: s.until, span: s.span, actions: [{ label: '15 minutes more', run: () => sleep((wall.sleep ? (wall.sleep.until - Date.now()) / 60_000 : 0) + 15) }, { label: 'Leave it on', run: () => sleep(null) }] });
  ticking = window.setInterval(() => {
    const left = s.until - Date.now();
    // Ten seconds before the end it gets quiet, not from one moment to the next.
    if (left < 10_000) for (const m of machines.values()) m.video.volume = Math.max(0, wall.volume * (left / 10_000));
    if (left > 0) return;
    window.clearInterval(ticking);
    set({ sleep: null });
    island.end('live:sleep');
    closeAll();
    if (document.fullscreenElement) void document.exitFullscreen().catch(() => undefined);
  }, 500);
}
export function sleep(minutes: number | null): void {
  set({ sleep: minutes ? { until: Date.now() + minutes * 60_000, span: minutes * 60_000 } : null });
  voices();
  clock();
}
