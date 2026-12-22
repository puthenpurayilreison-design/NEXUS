/** NX COUNT: a few seconds of confetti when the moment comes. Once, then everything is gone. */
import { isMotionDisabled } from '../../utils/motion';

const TONES = ['#ffd36b', '#ff7f8a', '#7cc7ff', '#9be08a', '#c9a2ff', '#ffffff'];

export function party(canvas: HTMLCanvasElement | null, seconds = 4.5): () => void {
  const g = canvas?.getContext('2d');
  if (!canvas || !g || isMotionDisabled()) return () => undefined;
  const k = Math.min(1.5, window.devicePixelRatio || 1);
  const w = (canvas.width = Math.round(canvas.clientWidth * k));
  const h = (canvas.height = Math.round(canvas.clientHeight * k));
  const bits = Array.from({ length: 130 }, (_, i) => {
    const left = i % 2 === 0;
    const a = (left ? -1 : 1) * (0.25 + Math.random() * 0.6);
    const v = h * (0.95 + Math.random() * 0.75);
    return { x: left ? -10 : w + 10, y: h * 0.86, vx: -Math.sin(a) * v, vy: -Math.cos(a) * v, r: (5 + Math.random() * 6) * k, a: Math.random() * 6, va: (Math.random() - 0.5) * 12, t: TONES[i % TONES.length] };
  });
  let raf = 0, last = 0, age = 0;
  const stop = () => {
    cancelAnimationFrame(raf);
    g.clearRect(0, 0, w, h);
  };
  const step = (now: number) => {
    // A frame that comes late moves things a little, never through the wall.
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    age += dt;
    if (age > seconds) return stop();
    g.clearRect(0, 0, w, h);
    const drag = Math.exp(-1.5 * dt);
    for (const b of bits) {
      b.vx *= drag;
      b.vy = b.vy * drag + h * 0.95 * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.a += b.va * dt;
      g.save();
      g.globalAlpha = Math.min(1, (seconds - age) / 1.2);
      g.translate(b.x, b.y);
      g.rotate(b.a);
      g.scale(1, Math.cos(b.a * 1.7));
      g.fillStyle = b.t;
      g.fillRect(-b.r, -b.r * 0.45, b.r * 2, b.r * 0.9);
      g.restore();
    }
    raf = requestAnimationFrame(step);
    return undefined;
  };
  raf = requestAnimationFrame(step);
  return stop;
}
