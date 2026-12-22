/**
 * The computer as a living map, drawn on one canvas. In the middle the processor: its threads, and around it
 * the last two minutes of every one of them, one ring each, now at the top. The programs turn around it: large
 * is much memory, near is much work. The lanes lead to memory, graphics, drives and network. Everything that
 * is lit or moves is a reading; a lane without a reading stays still.
 */
import type { FullSystemSnapshot, ProcessSummary } from '../../types/nexus';
import { programName, shortCard } from '../../utils/hardware';
import { formatBytes, formatSpeed } from '../../api/client';
import { mainDrives, storageLoad } from './Board';
import { coreLog } from './coreLog';

export interface Bubble { name: string; label: string; x: number; y: number; vx: number; vy: number; r: number; to: number; cpu: number; bytes: number; count: number; seen: number; alpha: number; tint: string }
interface Lane { path: [number, number][]; len: number; colour: string; flow: number; back: number; at: number; at2: number }
interface Tones { text: string; soft: string; muted: string; line: string; card: string; track: string; cpu: string; ram: string; gpu: string; disk: string; down: string; up: string; font: string; dark: boolean }
const TAU = Math.PI * 2, SPAN = 120_000;
const TINTS = ['#4f9cf9', '#a78bfa', '#f472b6', '#fb923c', '#34d399', '#22d3ee', '#facc15', '#f87171'];
/** The same program has the same colour every day. */
const tintOf = (name: string): string => TINTS[[...name].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % TINTS.length];

export class LiveMap {
  bubbles: Bubble[] = [];
  hot: string | null = null;
  private g: CanvasRenderingContext2D;
  private w = 0; private h = 0; private k = 1;
  private s: FullSystemSnapshot | null = null;
  private tones!: Tones;
  private lanes: Lane[] = [];
  private spin = 0; private load = 0; private cores: number[] = []; private fan = 0;
  private rings: HTMLCanvasElement = document.createElement('canvas');
  private ringsAt = 0;

  constructor(private canvas: HTMLCanvasElement) {
    this.g = canvas.getContext('2d')!;
    this.paintTones();
  }
  /** Middle, radius of the die, of the rings, of where programs may go. */
  private get at() {
    const { w, h } = this, small = w < 720, cx = w / 2, cy = h / 2, die = small ? 44 : Math.max(56, h * 0.112), inner = die + 14, outer = inner + (small ? 34 : Math.max(48, h * 0.1));
    return { cx, cy, die, inner, outer, small, rx: small ? w / 2 - 8 : Math.min(w / 2 - 216, h * 0.82), ry: h / 2 - (small ? 74 : 10) };
  }
  paintTones(): void {
    const css = getComputedStyle(this.canvas), v = (n: string, or: string) => css.getPropertyValue(n).trim() || or;
    this.tones = { text: v('--text-primary', '#fff'), soft: v('--text-secondary', '#ccd'), muted: v('--text-muted', '#99a'), line: v('--border-subtle', '#445'), card: v('--solid-card-subtle', '#111a30'), track: v('--nx-track', '#26304a'), cpu: v('--viz-cpu', '#3987e5'), ram: v('--viz-ram', '#1baf7a'), gpu: v('--viz-gpu', '#eb6834'), disk: v('--viz-disk', '#eda100'), down: v('--viz-down', '#3987e5'), up: v('--viz-up', '#eb6834'), font: css.fontFamily, dark: document.documentElement.dataset.theme !== 'light' };
    this.ringsAt = 0;
  }
  resize(w: number, h: number): void {
    if (!w || !h || (w === this.w && h === this.h)) return;
    const first = !this.w;
    this.k = Math.min(2, devicePixelRatio || 1);
    this.canvas.width = Math.round(w * this.k);
    this.canvas.height = Math.round(h * this.k);
    const dx = (w - this.w) / 2, dy = (h - this.h) / 2;
    this.w = w;
    this.h = h;
    if (!first) for (const b of this.bubbles) { b.x += dx; b.y += dy; }
    this.ringsAt = 0;
    this.layLanes();
  }
  read(s: FullSystemSnapshot): void {
    this.s = s;
    if (!this.w) return;
    const { cx, cy, small, outer } = this.at, top = [...s.top_processes].filter((p) => p.memory_bytes > 0).sort((a, b) => b.memory_bytes + b.cpu_pct * 4e7 - a.memory_bytes - a.cpu_pct * 4e7).slice(0, small ? 9 : 18);
    const most = Math.max(...top.map((p) => p.memory_bytes), 1), now = performance.now(), size = small ? 27 : 50;
    top.forEach((p: ProcessSummary, i) => {
      let b = this.bubbles.find((x) => x.name === p.name);
      if (!b) {
        const a = i * 2.399, r = outer + 60 + i * 9;
        b = { name: p.name, label: programName(p.name), x: cx + Math.cos(a) * r, y: cy + Math.sin(a) * r * 0.8, vx: 0, vy: 0, r: 4, to: 10, cpu: 0, bytes: 0, count: 1, seen: now, alpha: 0, tint: tintOf(p.name) };
        this.bubbles.push(b);
      }
      Object.assign(b, { seen: now, to: Math.max(9, Math.sqrt(p.memory_bytes / most) * size), cpu: p.cpu_pct, bytes: p.memory_bytes, count: p.count ?? 1 });
    });
    this.layLanes();
    this.ringsAt = 0;
  }
  /** The parts at the sides: where, how large, what they say. */
  private parts() {
    const { w, h, s } = this, { small } = this.at;
    if (!s) return [];
    const pw = small ? (w - 24) / 4 - 4 : 188, ph = small ? 58 : 104, m = small ? 8 : 6, disk = storageLoad(s), gpu = s.gpu.usage_pct;
    const at = small ? [[m, 0], [m + pw + 6, 0], [m + 2 * (pw + 6), 0], [m + 3 * (pw + 6), 0]] : [[m, h * 0.5 - ph - 40], [w - m - pw, h * 0.5 - ph - 40], [m, h * 0.5 + 40], [w - m - pw, h * 0.5 + 40]];
    return [
      { id: 'ram', name: 'Memory', x: at[0][0], y: at[0][1], load: s.memory.usage_pct, say: `${Math.round(s.memory.usage_pct)}%`, sub: `${formatBytes(s.memory.available_bytes, 0)} free`, c: this.tones.ram },
      { id: 'gpu', name: s.gpu.model ? shortCard(s.gpu.model) : 'Graphics', x: at[1][0], y: at[1][1], load: gpu ?? 0, say: gpu === null ? '—' : `${Math.round(gpu)}%`, sub: s.gpu.temperature_celsius !== null ? `${Math.round(s.gpu.temperature_celsius)} °C` : gpu === null ? 'no reading' : '', c: this.tones.gpu },
      { id: 'disk', name: 'Storage', x: at[2][0], y: at[2][1], load: disk ?? 0, say: disk === null ? '—' : `${Math.round(disk)}%`, sub: `${mainDrives(s).length === 1 ? '1 drive' : `${mainDrives(s).length} drives`}`, c: this.tones.disk },
      { id: 'net', name: 'Network', x: at[3][0], y: at[3][1], load: 0, say: '', sub: '', c: this.tones.down },
    ].map((p) => ({ ...p, w: pw, h: ph }));
  }
  private layLanes(): void {
    const s = this.s, { cx, cy, outer, small } = this.at;
    if (!s || !this.w) return;
    const old = this.lanes, busy = (bps: number) => (bps > 0 ? Math.min(1, Math.log10(1 + bps / 1500) / 5) : 0);
    this.lanes = this.parts().map((p, i) => {
      const left = p.x < cx - 1, sx = small ? p.x + p.w / 2 : left ? p.x + p.w : p.x, sy = small ? p.h + 2 : p.y + p.h / 2;
      const a = small ? Math.atan2(-1, (sx - cx) / 130) : Math.atan2((sy - cy) * 0.9, (sx - cx) * 0.62), ex = cx + Math.cos(a) * (outer + 5), ey = cy + Math.sin(a) * (outer + 5);
      // Like a lane on a board: straight, one bend of 45 degrees, straight.
      const bend = Math.min(Math.abs(ex - sx), Math.abs(ey - sy)), mx = small ? sx : ex - Math.sign(ex - sx) * bend, my = small ? ey - bend : sy, path: [number, number][] = [[sx, sy], [mx, my], [ex, ey]];
      const len = Math.hypot(mx - sx, my - sy) + Math.hypot(ex - mx, ey - my);
      const flow = p.id === 'net' ? busy(s.total_rx_bps) : p.id === 'disk' ? 0 : p.id === 'ram' ? s.cpu.global_usage_pct / 100 : p.load / 100;
      return { path, len, colour: p.id === 'net' ? this.tones.down : p.c, flow, back: p.id === 'net' ? busy(s.total_tx_bps) : flow, at: old[i]?.at ?? 0, at2: old[i]?.at2 ?? 0.5 };
    });
  }
  /** One step of time. Returns nothing: it draws. */
  frame(dt: number): void {
    const s = this.s;
    if (!s || !this.w) return;
    const ease = dt > 0 ? 1 - Math.exp(-dt * 3.4) : 1;
    this.load += (s.cpu.global_usage_pct / 100 - this.load) * ease;
    this.cores = s.cpu.per_core_usage_pct.map((v, i) => (this.cores[i] ?? 0) + (v / 100 - (this.cores[i] ?? 0)) * ease);
    this.spin += dt * (0.035 + this.load * 0.11);
    if ((s.gpu.usage_pct ?? 0) > 0) this.fan += dt * (0.6 + (s.gpu.usage_pct ?? 0) * 0.13);
    const steps = dt > 0 ? 1 : 260;
    for (let i = 0; i < steps; i += 1) this.move(dt > 0 ? dt : 0.03);
    this.draw(dt);
  }
  private move(dt: number): void {
    const { cx, cy, outer, rx, ry } = this.at, now = performance.now(), turn = 0.05 + this.load * 0.08;
    this.bubbles = this.bubbles.filter((b) => now - b.seen < 6000 || b.alpha > 0.02);
    for (const b of this.bubbles) {
      const here = now - b.seen < 5000, e = 1 - Math.exp(-dt * 3);
      b.alpha += ((here ? 1 : 0) - b.alpha) * e;
      b.r += ((here ? b.to : 3) - b.r) * e;
      const dx = b.x - cx, dy = b.y - cy, d = Math.hypot(dx, dy) || 1;
      // Much work pulls it in; the rest drifts further out, on an oval.
      const pull = Math.min(1, Math.sqrt(b.cpu / 12)), a = Math.atan2(dy / ry, dx / rx), far = Math.hypot(Math.cos(a) * (rx - b.r - 6), Math.sin(a) * (ry - b.r - 6)), near = outer + 12 + b.r, want = near + (Math.max(near, far) - near) * (0.86 - pull * 0.86);
      const f = (want - d) * 2.2;
      b.vx += (dx / d) * f * dt - (dy / d) * turn * d * 0.55 * dt;
      b.vy += (dy / d) * f * dt + (dx / d) * turn * d * 0.55 * dt;
    }
    for (let i = 0; i < this.bubbles.length; i += 1) for (let j = i + 1; j < this.bubbles.length; j += 1) {
      const p = this.bubbles[i], q = this.bubbles[j], dx = q.x - p.x, dy = q.y - p.y, d = Math.hypot(dx, dy) || 0.1, over = p.r + q.r + 5 - d;
      if (over <= 0) continue;
      const m = p.r * p.r + q.r * q.r, ux = dx / d, uy = dy / d, a = (over * q.r * q.r) / m, b = (over * p.r * p.r) / m;
      p.x -= ux * a * 0.4; p.y -= uy * a * 0.4; q.x += ux * b * 0.4; q.y += uy * b * 0.4;
    }
    const keep = Math.exp(-dt * 2.4);
    for (const b of this.bubbles) {
      b.vx *= keep; b.vy *= keep;
      b.x += b.vx * dt; b.y += b.vy * dt;
      const dx = b.x - cx, dy = b.y - cy, d = Math.hypot(dx, dy) || 1, least = outer + 9 + b.r;
      if (d < least) { b.x = cx + (dx / d) * least; b.y = cy + (dy / d) * least; }
      b.y = Math.max(cy - ry + b.r, Math.min(cy + ry - b.r, b.y));
      b.x = Math.max(cx - rx + b.r, Math.min(cx + rx - b.r, b.x));
    }
  }
  /** The rings of the past change only with a new reading: they are drawn once and turned by the time. */
  private drawRings(): void {
    const { inner, outer } = this.at, log = coreLog(), n = Math.max(1, this.s?.cpu.per_core_usage_pct.length ?? 1), size = Math.ceil(outer * 2 + 4), c = this.rings;
    c.width = c.height = Math.round(size * this.k);
    const g = c.getContext('2d')!, step = (outer - inner) / n, end = log[log.length - 1]?.t ?? 0;
    g.setTransform(this.k, 0, 0, this.k, (size / 2) * this.k, (size / 2) * this.k);
    g.lineWidth = Math.max(0.8, step - Math.min(1.2, step * 0.2));
    g.strokeStyle = this.tones.track;
    g.globalAlpha = 0.5;
    for (let i = 0; i < n; i += 1) { g.beginPath(); g.arc(0, 0, inner + step * (i + 0.5), 0, TAU); g.stroke(); }
    g.strokeStyle = this.tones.cpu;
    for (let q = 1; q < log.length; q += 1) {
      const a1 = -Math.PI / 2 - ((end - log[q].t) / SPAN) * TAU * 0.97, a0 = -Math.PI / 2 - ((end - Math.max(log[q - 1].t, log[q].t - 4000)) / SPAN) * TAU * 0.97;
      if (end - log[q].t > SPAN) continue;
      for (let i = 0; i < n; i += 1) {
        const v = Math.min(1, (log[q].v[i] ?? 0) / 100);
        if (v < 0.015) continue;
        g.globalAlpha = 0.22 + Math.sqrt(v) * 0.78;
        g.beginPath();
        g.arc(0, 0, inner + step * (i + 0.5), a0, a1 + 0.004);
        g.stroke();
      }
    }
    this.ringsAt = performance.now();
  }
  private words(t: string, x: number, y: number, size: number, weight: number, colour: string, most?: number): void {
    const g = this.g;
    g.font = `${weight} ${size}px ${this.tones.font}`;
    g.fillStyle = colour;
    let out = t;
    if (most) while (out.length > 2 && g.measureText(out).width > most) out = `${out.replace(/…$/, '').slice(0, -1)}…`;
    g.fillText(out, x, y);
  }
  private draw(dt: number): void {
    const g = this.g, { w, h, k, tones: c } = this, { cx, cy, die, inner, outer, small, rx, ry } = this.at;
    g.setTransform(k, 0, 0, k, 0, 0);
    g.clearRect(0, 0, w, h);
    g.textBaseline = 'middle';
    g.lineCap = 'round';
    g.lineJoin = 'round';
    // Heat of the processor, as light behind it.
    const glow = g.createRadialGradient(cx, cy, die, cx, cy, outer * (1.5 + this.load * 0.9));
    glow.addColorStop(0, c.cpu);
    glow.addColorStop(1, 'transparent');
    g.globalAlpha = (c.dark ? 0.1 : 0.07) + this.load * 0.24;
    g.fillStyle = glow;
    g.fillRect(cx - outer * 3, cy - outer * 3, outer * 6, outer * 6);
    // Where programs go: three ovals, "busy" inside, "resting" outside.
    g.globalAlpha = 0.55;
    g.strokeStyle = c.line;
    g.lineWidth = 1;
    g.setLineDash([2, 7]);
    for (const q of [0.42, 0.72, 1]) { g.beginPath(); g.ellipse(cx, cy, outer + (rx - outer) * q, outer + (ry - outer) * q, 0, 0, TAU); g.stroke(); }
    g.setLineDash([]);
    this.drawLanes(dt);
    if (!this.ringsAt) this.drawRings();
    g.globalAlpha = 1;
    const rs = this.rings.width / k;
    g.drawImage(this.rings, cx - rs / 2, cy - rs / 2, rs, rs);
    // The hand of now.
    g.strokeStyle = c.text;
    g.lineWidth = 2;
    g.beginPath(); g.moveTo(cx, cy - inner + 2); g.lineTo(cx, cy - outer - 4); g.stroke();
    this.drawDie(cx, cy, die);
    for (const p of this.parts()) this.drawPart(p, small);
    this.drawBubbles(cx, cy, outer);
    g.globalAlpha = 1;
  }
  private drawDie(cx: number, cy: number, r: number): void {
    const g = this.g, c = this.tones, n = this.cores.length, side = r * 1.36, x = cx - side / 2, y = cy - side / 2;
    g.fillStyle = c.card;
    g.beginPath(); g.arc(cx, cy, r + 6, 0, TAU); g.fill();
    g.strokeStyle = c.line; g.lineWidth = 1; g.stroke();
    let cols = Math.ceil(Math.sqrt(n));
    for (let q = cols; q <= n; q += 1) if (n % q === 0 && q / (n / q) <= 2) { cols = q; break; }
    const rows = Math.ceil(n / cols), gap = n > 16 ? 2 : 3, cw = (side - gap * (cols - 1)) / cols, ch = (side - gap * (rows - 1)) / rows;
    this.cores.forEach((v, i) => {
      const px = x + (i % cols) * (cw + gap), py = y + Math.floor(i / cols) * (ch + gap), rr = Math.min(4, cw / 4);
      g.globalAlpha = 1;
      g.fillStyle = c.track;
      g.beginPath(); g.roundRect(px, py, cw, ch, rr); g.fill();
      g.save(); g.clip();
      g.globalAlpha = 0.35 + v * 0.65;
      g.fillStyle = c.cpu;
      g.fillRect(px, py + ch * (1 - v), cw, ch * v);
      g.restore();
    });
    g.globalAlpha = 1;
    g.textAlign = 'center';
    const t = `${Math.round(this.load * 100)}%`, tw = r * 0.98;
    g.fillStyle = c.card;
    g.beginPath(); g.roundRect(cx - tw / 2, cy - 13, tw, 26, 13); g.fill();
    this.words(t, cx, cy + 1, 16, 700, c.text);
  }
  private drawLanes(dt: number): void {
    const g = this.g;
    for (const l of this.lanes) {
      const [a, b, e] = l.path;
      for (const o of [-5, 0, 5]) {
        g.globalAlpha = o ? 0.22 : 0.42;
        g.strokeStyle = l.colour;
        g.lineWidth = 1.4;
        g.beginPath(); g.moveTo(a[0], a[1] + o); g.lineTo(b[0], b[1] + o); g.lineTo(e[0], e[1] + o); g.stroke();
      }
      g.globalAlpha = 0.9;
      g.fillStyle = l.colour;
      g.beginPath(); g.arc(a[0], a[1], 3.4, 0, TAU); g.fill();
      l.at = (l.at + (dt * (30 + l.flow * 190)) / Math.max(40, l.len)) % 1;
      l.at2 = (l.at2 + (dt * (30 + l.back * 190)) / Math.max(40, l.len)) % 1;
      const first = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const spot = (q: number): [number, number] => { const d = q * l.len; return d < first ? [a[0] + ((b[0] - a[0]) * d) / first, a[1] + ((b[1] - a[1]) * d) / first] : [b[0] + ((e[0] - b[0]) * (d - first)) / Math.max(1, l.len - first), b[1] + ((e[1] - b[1]) * (d - first)) / Math.max(1, l.len - first)]; };
      const send = (flow: number, at: number, way: 1 | -1, o: number, colour: string) => {
        if (flow < 0.02) return;
        const many = 1 + Math.round(flow * 6);
        g.strokeStyle = colour;
        g.lineWidth = 3.2;
        for (let i = 0; i < many; i += 1) {
          const q = (at + i / many) % 1, p = way > 0 ? q : 1 - q, [x, y] = spot(p), [x2, y2] = spot(Math.max(0, Math.min(1, p - (way * (6 + flow * 12)) / l.len)));
          g.globalAlpha = Math.min(1, Math.min(q, 1 - q) * 9);
          g.beginPath(); g.moveTo(x2, y2 + o); g.lineTo(x, y + o); g.stroke();
        }
      };
      send(l.flow, l.at, 1, -5, l.colour);
      send(l.back, l.at2, -1, 5, l.colour === this.tones.down ? this.tones.up : l.colour);
    }
  }
  private drawPart(p: ReturnType<LiveMap['parts']>[number], small: boolean): void {
    const g = this.g, c = this.tones, s = this.s!;
    g.globalAlpha = 1;
    g.fillStyle = c.card;
    g.strokeStyle = c.line;
    g.lineWidth = 1;
    g.beginPath(); g.roundRect(p.x + 0.5, p.y + 0.5, p.w - 1, p.h - 1, small ? 12 : 18); g.fill(); g.stroke();
    g.textAlign = 'left';
    const pad = small ? 9 : 14;
    this.words(small ? { ram: 'RAM', gpu: 'GPU', disk: 'Disk', net: 'Net' }[p.id]! : p.name, p.x + pad, p.y + (small ? 17 : 21), small ? 11 : 13, 600, c.soft, p.w - pad * 2 - (small ? 0 : 44));
    if (small) {
      this.words(p.id === 'net' ? formatSpeed(s.total_rx_bps).replace(/\.\d+/, '').replace('/s', '') : p.say, p.x + pad, p.y + 39, 14, 700, c.text, p.w - pad * 2);
      return;
    }
    g.textAlign = 'right';
    if (p.say) this.words(p.say, p.x + p.w - pad, p.y + 21, 17, 700, c.text);
    g.textAlign = 'left';
    const bx = p.x + pad, by = p.y + 38, bw = p.w - pad * 2;
    if (p.id === 'ram') {
      // Sticks with their chips: as many are lit as memory is in use.
      const sticks = Math.max(1, Math.min(4, s.memory.modules?.length ?? 2)), sh = Math.min(17, (52 - (sticks - 1) * 5) / sticks), chips = 10, lit = (p.load / 100) * sticks * chips;
      for (let i = 0; i < sticks; i += 1) {
        const y = by + i * (sh + 5);
        g.fillStyle = c.track; g.beginPath(); g.roundRect(bx, y, bw, sh, 3); g.fill();
        for (let q = 0; q < chips; q += 1) { const v = Math.max(0, Math.min(1, lit - (i * chips + q))); g.globalAlpha = 0.16 + v * 0.84; g.fillStyle = p.c; const cw = (bw - 8) / chips; g.beginPath(); g.roundRect(bx + 4 + q * cw + 1.5, y + 3, cw - 3, sh - 6, 1.5); g.fill(); }
        g.globalAlpha = 1;
      }
      if (sticks < 3) this.words(p.sub, bx, p.y + p.h - 13, 12, 500, c.muted);
    } else if (p.id === 'gpu') {
      g.fillStyle = c.track; g.beginPath(); g.roundRect(bx, by, bw, 34, 7); g.fill();
      g.save(); g.clip(); g.globalAlpha = 0.5; g.fillStyle = p.c; g.fillRect(bx, by, (bw * p.load) / 100, 34); g.restore();
      for (const q of [0.26, 0.74]) {
        const x = bx + bw * q, y = by + 17;
        g.globalAlpha = 1; g.fillStyle = c.card; g.beginPath(); g.arc(x, y, 14, 0, TAU); g.fill();
        g.strokeStyle = c.muted; g.lineWidth = 2.4; g.globalAlpha = 0.75;
        for (let i = 0; i < 7; i += 1) { const a = this.fan + (i / 7) * TAU; g.beginPath(); g.arc(x + Math.cos(a) * 6.2, y + Math.sin(a) * 6.2, 5.2, a + 0.5, a + 2.2); g.stroke(); }
        g.globalAlpha = 1; g.fillStyle = p.load > 2 ? p.c : c.muted; g.beginPath(); g.arc(x, y, 3.4, 0, TAU); g.fill();
      }
      this.words(p.sub, bx, p.y + p.h - 14, 12, 500, c.muted);
    } else if (p.id === 'disk') {
      const list = mainDrives(s).slice(0, 3), dh = 34 / Math.max(1, Math.min(2, list.length)) - 2;
      list.slice(0, 2).forEach((d, i) => {
        const y = by + i * (dh + 4), cells = 26, cw = bw / cells;
        for (let q = 0; q < cells; q += 1) { const v = Math.max(0, Math.min(1, (d.usage_pct / 100) * cells - q)); g.globalAlpha = 0.18 + v * 0.82; g.fillStyle = v ? (d.usage_pct >= 90 ? '#f0566f' : p.c) : c.muted; g.beginPath(); g.roundRect(bx + q * cw + 0.8, y, cw - 1.6, dh, 2); g.fill(); }
      });
      g.globalAlpha = 1;
      this.words(`${p.sub}, ${formatBytes(mainDrives(s).reduce((n, d) => n + d.available_bytes, 0), 0)} free`, bx, p.y + p.h - 13, 12, 500, c.muted, bw);
    } else {
      // Up above the line, down below it, over the last two minutes.
      const past = s.history.slice(-60), most = Math.max(20_000, ...past.map((v) => Math.max(v.rx_bps, v.tx_bps))), mid = by + 11;
      for (const [key, colour, way] of [['tx_bps', c.up, -1], ['rx_bps', c.down, 1]] as const) {
        g.fillStyle = colour; g.globalAlpha = 0.85; g.beginPath(); g.moveTo(bx, mid);
        past.forEach((v, i) => g.lineTo(bx + (i / Math.max(1, past.length - 1)) * bw, mid + way * (0.8 + Math.sqrt(v[key] / most) * 11)));
        g.lineTo(bx + bw, mid); g.closePath(); g.fill();
      }
      g.globalAlpha = 1;
      this.words(`↓ ${formatSpeed(s.total_rx_bps)}`, bx, p.y + p.h - 26, 12, 600, c.soft, bw);
      this.words(`↑ ${formatSpeed(s.total_tx_bps)}`, bx, p.y + p.h - 11, 12, 600, c.soft, bw);
    }
  }
  private drawBubbles(cx: number, cy: number, outer: number): void {
    const g = this.g, c = this.tones;
    for (const b of [...this.bubbles].sort((p, q) => Number(p.name === this.hot) - Number(q.name === this.hot))) {
      const hot = b.name === this.hot, dim = this.hot && !hot ? 0.35 : 1, busy = Math.min(1, b.cpu / 25);
      if (b.cpu >= 0.8 || hot) {
        const d = Math.hypot(b.x - cx, b.y - cy) || 1, sx = cx + ((b.x - cx) / d) * (outer + 4), sy = cy + ((b.y - cy) / d) * (outer + 4);
        g.globalAlpha = b.alpha * dim * (0.25 + busy * 0.6); g.strokeStyle = b.tint; g.lineWidth = 1 + busy * 3.4;
        g.beginPath(); g.moveTo(sx, sy); g.lineTo(b.x, b.y); g.stroke();
      }
      g.globalAlpha = b.alpha * dim;
      g.fillStyle = c.card; g.beginPath(); g.arc(b.x, b.y, b.r, 0, TAU); g.fill();
      const f = g.createRadialGradient(b.x - b.r * 0.35, b.y - b.r * 0.45, b.r * 0.1, b.x, b.y, b.r);
      f.addColorStop(0, `${b.tint}aa`); f.addColorStop(1, `${b.tint}44`);
      g.fillStyle = f; g.fill();
      // Its share of the processor, as an arc on its edge.
      g.strokeStyle = b.tint; g.lineWidth = hot ? 3 : 1.4; g.globalAlpha = b.alpha * dim * 0.75; g.stroke();
      if (b.cpu > 0.4) { g.globalAlpha = b.alpha * dim; g.lineWidth = 4; g.beginPath(); g.arc(b.x, b.y, b.r + 1, -Math.PI / 2, -Math.PI / 2 + Math.min(1, b.cpu / 100) * TAU); g.stroke(); }
      g.textAlign = 'center'; g.globalAlpha = b.alpha * dim;
      if (b.r > 20) {
        // Two words get a line each: "Google" and "Chrome" can be read, "Google …" cannot.
        const parts = b.label.split(' '), two = b.r > 30 && parts.length > 1, size = Math.min(13, 9 + b.r / 12);
        if (two) { this.words(parts[0], b.x, b.y - 14, size, 650, c.text, b.r * 1.6); this.words(parts.slice(1).join(' '), b.x, b.y + 1, size, 650, c.text, b.r * 1.8); } else this.words(b.label, b.x, b.y - (b.r > 27 ? 6 : 0), size, 650, c.text, b.r * 1.8);
        if (b.r > 27) this.words(formatBytes(b.bytes, 0), b.x, b.y + (two ? 17 : 10), 11, 500, c.soft, b.r * 1.7);
      }
    }
  }
  find(x: number, y: number): Bubble | null {
    return [...this.bubbles].reverse().find((b) => b.alpha > 0.5 && Math.hypot(b.x - x, b.y - y) < Math.max(13, b.r)) ?? null;
  }
}
