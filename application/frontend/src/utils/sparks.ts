/** Small light, drawn on a canvas: the sparks of a finished job, and the fireworks of a day that has come. */
interface Bit { x: number; y: number; vx: number; vy: number; age: number; life: number; r: number; c: string; g: number; drag: number; spin?: number }

function loop(canvas: HTMLCanvasElement, step: (g: CanvasRenderingContext2D, dt: number, w: number, h: number, k: number) => boolean): () => void {
  const g = canvas.getContext('2d');
  if (!g) return () => undefined;
  const k = Math.min(1.5, window.devicePixelRatio || 1);
  const w = canvas.clientWidth, h = canvas.clientHeight;
  canvas.width = Math.round(w * k);
  canvas.height = Math.round(h * k);
  g.scale(k, k);
  let raf = 0, last = 0;
  const run = (now: number) => {
    // A late picture moves things a little, never through the wall.
    const dt = last ? Math.min(0.04, (now - last) / 1000) : 0.016;
    last = now;
    if (step(g, dt, w, h, k)) raf = requestAnimationFrame(run);
    else g.clearRect(0, 0, w, h);
  };
  raf = requestAnimationFrame(run);
  return () => cancelAnimationFrame(raf);
}
const move = (b: Bit, dt: number): void => {
  const d = Math.exp(-b.drag * dt);
  b.age += dt;
  b.vx *= d;
  b.vy = b.vy * d + b.g * dt;
  b.x += b.vx * dt;
  b.y += b.vy * dt;
};
/** A streak from where it was to where it is: quick ones are long, slow ones are points. */
const streak = (g: CanvasRenderingContext2D, b: Bit, long: number): void => {
  const left = 1 - b.age / b.life;
  if (left <= 0) return;
  g.globalAlpha = Math.min(1, left * 1.6);
  g.strokeStyle = b.c;
  g.lineWidth = b.r * (0.4 + 0.6 * left);
  g.beginPath();
  g.moveTo(b.x - b.vx * long, b.y - b.vy * long);
  g.lineTo(b.x + 0.01, b.y);
  g.stroke();
};

export function sparks(canvas: HTMLCanvasElement | null, colours: string[], radius = 62): () => void {
  if (!canvas) return () => undefined;
  const cx = canvas.clientWidth / 2, cy = canvas.clientHeight / 2;
  const bits: Bit[] = Array.from({ length: 44 }, (_, i) => {
    const a = (i / 44) * Math.PI * 2 + (Math.random() - 0.5) * 0.2, v = 190 + Math.random() * 260;
    return { x: cx + Math.cos(a) * radius, y: cy + Math.sin(a) * radius, vx: Math.cos(a) * v, vy: Math.sin(a) * v, age: 0, life: 0.45 + Math.random() * 0.55, r: 1.6 + Math.random() * 2.6, c: colours[i % colours.length], g: 210, drag: 4.4 };
  });
  return loop(canvas, (g, dt, w, h) => {
    g.clearRect(0, 0, w, h);
    g.lineCap = 'round';
    let any = false;
    for (const b of bits) {
      move(b, dt);
      if (b.age < b.life) any = true;
      streak(g, b, 0.028);
    }
    g.globalAlpha = 1;
    return any;
  });
}

const NIGHT = [['#ffd36b', '#fff3cf'], ['#ff7f8a', '#ffd6da'], ['#7cc7ff', '#e2f3ff'], ['#9be08a', '#e9ffe2'], ['#c9a2ff', '#f1e6ff'], ['#ffb15c', '#fff0db']];
/** Rockets rise, open and fall slowly. Each has its own shape: a ball, a ring, a palm. */
export function fireworks(canvas: HTMLCanvasElement | null, seconds = 5.4): () => void {
  if (!canvas) return () => undefined;
  let t = 0, next = 0, n = 0;
  const rockets: (Bit & { top: number; tone: string[]; shape: number })[] = [];
  let bits: Bit[] = [];
  return loop(canvas, (g, dt, w, h) => {
    t += dt;
    if (t >= next && t < seconds - 1.7) {
      const x = w * (0.14 + 0.72 * ((n * 0.618 + 0.21) % 1)), top = h * (0.14 + 0.26 * ((n * 0.377) % 1));
      rockets.push({ x, y: h + 8, vx: (Math.random() - 0.5) * 50, vy: -Math.sqrt(2 * 620 * (h - top)), age: 0, life: 9, r: 2.4, c: '#fff1cf', g: 620, drag: 0, top, tone: NIGHT[n % NIGHT.length], shape: n % 3 });
      n += 1;
      next = t + (n < 3 ? 0.16 : 0.3 + Math.random() * 0.28);
    }
    // What was drawn fades instead of being wiped: that is the trail.
    g.globalCompositeOperation = 'destination-out';
    g.globalAlpha = 1 - Math.exp(-7.5 * dt);
    g.fillStyle = '#000';
    g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'lighter';
    g.lineCap = 'round';
    for (let i = rockets.length - 1; i >= 0; i -= 1) {
      const r = rockets[i];
      move(r, dt);
      streak(g, r, 0.03);
      if (r.vy < 40 && r.age > 0.2 && r.vy > -90) {
        rockets.splice(i, 1);
        const many = Math.min(130, Math.round(w / 9) + 40), size = Math.min(w, h) * 0.62;
        for (let k = 0; k < many; k += 1) {
          const a = (k / many) * Math.PI * 2 + Math.random() * 0.1, far = r.shape === 1 ? 0.94 + Math.random() * 0.1 : Math.sqrt(Math.random()) * 1.06, up = r.shape === 2 ? 0.55 : 1;
          bits.push({ x: r.x, y: r.y, vx: Math.cos(a) * size * far * up, vy: Math.sin(a) * size * far * up - (r.shape === 2 ? size * 0.22 : 0), age: Math.random() * 0.12, life: 1.1 + Math.random() * (r.shape === 2 ? 1.3 : 0.8), r: 1.5 + Math.random() * 1.6, c: r.tone[k % 5 === 0 ? 1 : 0], g: r.shape === 2 ? 150 : 95, drag: 2.5 });
        }
        const glow = g.createRadialGradient(r.x, r.y, 0, r.x, r.y, size * 0.45);
        glow.addColorStop(0, `${r.tone[1]}cc`);
        glow.addColorStop(0.25, `${r.tone[0]}44`);
        glow.addColorStop(1, `${r.tone[0]}00`);
        g.globalAlpha = 0.8;
        g.fillStyle = glow;
        g.fillRect(r.x - size, r.y - size, size * 2, size * 2);
      }
    }
    bits = bits.filter((b) => b.age < b.life);
    for (const b of bits) {
      move(b, dt);
      streak(g, b, 0.02);
    }
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    return t < seconds || bits.length > 0;
  });
}
