/**
 * Sound and pictures together. The sound goes straight to the speakers, while a picture still has to be put on the
 * screen: where the graphics card is busy, it comes late, and the sound is heard first. This measures how late the
 * pictures are, from what the browser says about each one it shows, and makes the sound wait as long. What nobody can
 * measure (a slow screen) is added by hand, and kept for this computer.
 */
const KEY = 'nexus.player.later.v1';
/** By hand, in thousandths of a second. */
export function laterNow(): number {
  try { return Math.min(500, Math.max(0, Number(localStorage.getItem(KEY)) || 0)); } catch { return 0; }
}
export function setLater(ms: number): void {
  try { localStorage.setItem(KEY, String(ms)); } catch { /* for this film only */ }
}

type Frame = { mediaTime: number; expectedDisplayTime: number };
type Film = HTMLVideoElement & { requestVideoFrameCallback?: (f: (now: number, m: Frame) => void) => number; cancelVideoFrameCallback?: (id: number) => void };

/** Less than this nobody notices: the sound is left alone. */
const LEAST = 0.045, MOST = 0.6;

export function keepInTime(film: Film): { later: (ms: number) => void; stop: () => void } {
  let hand = laterNow() / 1000, late = 0, call = 0, over = false;
  let sound: { ctx: AudioContext; wait: DelayNode } | null = null;
  const seen: number[] = [];

  const apply = (): void => {
    const want = Math.min(MOST, hand + late);
    if (!sound) {
      if (want < 0.01) return;
      // Only now, and never before it is needed: from here on the sound of this film goes through here.
      try {
        const ctx = new AudioContext({ latencyHint: 'interactive' }), wait = ctx.createDelay(1);
        ctx.createMediaElementSource(film).connect(wait).connect(ctx.destination);
        sound = { ctx, wait };
      } catch {
        return;
      }
    }
    if (sound.ctx.state === 'suspended') void sound.ctx.resume();
    // Going through here takes a moment by itself: that much is waited already.
    const own = (sound.ctx.baseLatency || 0) + (sound.ctx.outputLatency || 0);
    sound.wait.delayTime.setTargetAtTime(Math.max(0, want - own), sound.ctx.currentTime, 0.08);
  };

  const each = (_: number, m: Frame): void => {
    if (over) return;
    if (!film.paused && !film.seeking && film.playbackRate === 1) {
      seen.push(film.currentTime + (m.expectedDisplayTime - performance.now()) / 1000 - m.mediaTime);
      if (seen.length >= 60) {
        // The middle one: a single hiccup says nothing about the others.
        const mid = seen.sort((a, b) => a - b)[30];
        seen.length = 0;
        const now = mid > LEAST ? Math.min(MOST, mid) : 0;
        if (Math.abs(now - late) > 0.02) { late = now; apply(); }
      }
    } else seen.length = 0;
    call = film.requestVideoFrameCallback!(each);
  };
  const wake = () => { if (sound?.ctx.state === 'suspended') void sound.ctx.resume(); };
  film.addEventListener('play', wake);
  if (film.requestVideoFrameCallback) call = film.requestVideoFrameCallback(each);
  if (hand) apply();
  return {
    later: (ms) => { hand = ms / 1000; apply(); },
    stop: () => {
      over = true;
      film.removeEventListener('play', wake);
      if (call) film.cancelVideoFrameCallback?.(call);
      void sound?.ctx.close().catch(() => undefined);
    },
  };
}
