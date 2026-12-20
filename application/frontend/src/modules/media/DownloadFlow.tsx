import React, { useEffect, useRef } from 'react';
import type { SupportedPlatformLogoId } from '../../utils/platformDetect';
import { isMotionDisabled } from '../../utils/motion';

/**
 * The file on its way, drawn in the colours and shapes of where it comes from.
 *
 * A track fills with the real progress (eased, never ahead of it). Small things of the
 * platform travel along it into the head of the bar: frames of film for YouTube, glitched
 * notes for TikTok, story rings for Instagram, bubbles for Facebook, post lines for X,
 * plain packets for any other site. They move faster when the download is faster, and
 * when the file is saved the head opens in one short burst. Nothing is drawn while
 * nothing arrives: the loop stops by itself.
 */
type Kind = SupportedPlatformLogoId | 'site';

interface Look {
  /** Colours of the bar, from start to head. */
  bar: string[];
  /** Colours of the things that travel. */
  bits: string[];
  draw: (c: CanvasRenderingContext2D, x: number, y: number, s: number, k: number, t: number, col: string) => void;
}

const TAU = Math.PI * 2;
const roundRect = (c: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) => {
  c.beginPath();
  c.roundRect(x, y, w, h, r);
};

const LOOKS: Record<Kind, Look> = {
  youtube: {
    bar: ['#ff6b6b', '#ff2d2d'],
    bits: ['#ff3b3b', '#ffffff'],
    // A frame of film with a play mark.
    draw: (c, x, y, s, k, _t, col) => {
      const w = s * 1.6, h = s;
      roundRect(c, x - w / 2, y - h / 2, w, h, s * 0.22);
      c.fillStyle = k % 3 === 0 ? '#ffffff' : col;
      c.fill();
      c.fillStyle = k % 3 === 0 ? '#ff2d2d' : '#ffffff';
      c.beginPath();
      c.moveTo(x - s * 0.22, y - s * 0.28);
      c.lineTo(x + s * 0.3, y);
      c.lineTo(x - s * 0.22, y + s * 0.28);
      c.closePath();
      c.fill();
    },
  },
  tiktok: {
    bar: ['#25f4ee', '#fe2c55'],
    bits: ['#25f4ee', '#fe2c55'],
    // A note, drawn twice a little apart, cyan and red, like the logo.
    draw: (c, x, y, s, k, t) => {
      const note = (dx: number, dy: number, col: string) => {
        c.strokeStyle = col;
        c.fillStyle = col;
        c.lineWidth = s * 0.2;
        c.beginPath();
        c.arc(x + dx - s * 0.2, y + dy + s * 0.3, s * 0.24, 0, TAU);
        c.fill();
        c.beginPath();
        c.moveTo(x + dx + s * 0.02, y + dy + s * 0.3);
        c.lineTo(x + dx + s * 0.02, y + dy - s * 0.42);
        c.quadraticCurveTo(x + dx + s * 0.2, y + dy - s * 0.1, x + dx + s * 0.42, y + dy - s * 0.16);
        c.stroke();
      };
      const j = Math.sin(t * 9 + k) * s * 0.06;
      c.globalCompositeOperation = 'lighter';
      note(-s * 0.08 + j, 0, '#25f4ee');
      note(s * 0.08 - j, s * 0.04, '#fe2c55');
      c.globalCompositeOperation = 'source-over';
    },
  },
  instagram: {
    bar: ['#feda75', '#fa7e1e', '#d62976', '#962fbf', '#4f5bd5'],
    bits: ['#feda75', '#fa7e1e', '#d62976', '#962fbf'],
    // A story ring around a small dot.
    draw: (c, x, y, s, k, t, col) => {
      c.lineWidth = s * 0.18;
      c.strokeStyle = col;
      c.beginPath();
      c.arc(x, y, s * 0.5, t * 2 + k, t * 2 + k + TAU * 0.86);
      c.stroke();
      c.fillStyle = col;
      c.beginPath();
      c.arc(x, y, s * 0.2, 0, TAU);
      c.fill();
    },
  },
  facebook: {
    bar: ['#58a6ff', '#1877f2'],
    bits: ['#1877f2', '#58a6ff', '#ffffff'],
    // A chat bubble.
    draw: (c, x, y, s, _k, _t, col) => {
      c.fillStyle = col;
      c.beginPath();
      c.ellipse(x, y, s * 0.6, s * 0.46, 0, 0, TAU);
      c.fill();
      c.beginPath();
      c.moveTo(x - s * 0.28, y + s * 0.3);
      c.lineTo(x - s * 0.44, y + s * 0.62);
      c.lineTo(x - s * 0.02, y + s * 0.4);
      c.fill();
    },
  },
  x: {
    bar: ['#8b8f98', '#e7e9ea'],
    bits: ['#e7e9ea', '#8b8f98'],
    // A post: a round face and two lines.
    draw: (c, x, y, s, k, _t, col) => {
      c.fillStyle = col;
      c.beginPath();
      c.arc(x - s * 0.55, y, s * 0.22, 0, TAU);
      c.fill();
      roundRect(c, x - s * 0.22, y - s * 0.22, s * (0.9 + (k % 3) * 0.2), s * 0.14, s * 0.07);
      c.fill();
      roundRect(c, x - s * 0.22, y + s * 0.06, s * 0.66, s * 0.14, s * 0.07);
      c.fill();
    },
  },
  site: {
    bar: ['#7cc4ff', '#338ced'],
    bits: ['#7cc4ff', '#338ced'],
    // A packet.
    draw: (c, x, y, s, _k, _t, col) => {
      roundRect(c, x - s * 0.36, y - s * 0.36, s * 0.72, s * 0.72, s * 0.18);
      c.fillStyle = col;
      c.fill();
    },
  },
};

interface Bit {
  x: number;
  y: number;
  v: number;
  s: number;
  k: number;
}

const H = 46;

export const DownloadFlow: React.FC<{
  platform: SupportedPlatformLogoId | null;
  /** 0..100, or null while the size is not known yet. */
  pct: number | null;
  /** Bytes a second, to set the pace. */
  speed: number;
  done: boolean;
  light?: boolean;
}> = ({ platform, pct, speed, done, light }) => {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef({ pct, speed, done });
  live.current = { pct, speed, done };
  const kick = useRef<() => void>(() => undefined);
  const look = LOOKS[platform ?? 'site'] ?? LOOKS.site;

  useEffect(() => {
    const cv = canvas.current;
    const el = box.current;
    const c = cv?.getContext('2d');
    if (!cv || !el || !c) return undefined;
    const still = isMotionDisabled();
    let raf = 0;
    let last = performance.now();
    let shown = live.current.pct ?? 0;
    let t = 0;
    let burst = -1;
    let wasDone = live.current.done;
    let born = 0;
    const bits: Bit[] = [];

    const frame = (now: number) => {
      raf = 0;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      t += dt;
      const { pct: p, speed: sp, done: fin } = live.current;
      const w = el.clientWidth;
      const dpr = window.devicePixelRatio || 1;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(H * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(H * dpr);
      }
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, w, H);

      // The bar eases toward the real value; an unknown size shows a soft moving glow.
      const goal = fin ? 100 : p ?? shown;
      shown = still ? goal : shown + (goal - shown) * (1 - Math.exp(-dt * 6));
      const left = 8, right = w - 8, ty = H - 12, th = 6;
      const head = left + ((right - left) * Math.max(0, Math.min(100, shown))) / 100;
      const unknown = p === null && !fin;
      const glow = left + (0.5 + 0.5 * Math.sin(t * 2.2)) * (right - left - 60);
      roundRect(c, left, ty, right - left, th, th / 2);
      c.fillStyle = light ? 'rgba(15, 23, 42, 0.08)' : 'rgba(255, 255, 255, 0.08)';
      c.fill();
      if (head > left + 1) {
        const g = c.createLinearGradient(left, 0, Math.max(head, left + 40), 0);
        look.bar.forEach((col, i) => g.addColorStop(look.bar.length === 1 ? 0 : i / (look.bar.length - 1), col));
        roundRect(c, left, ty, head - left, th, th / 2);
        c.fillStyle = g;
        c.fill();
        // A light that runs along the filled part.
        if (!still && !fin) {
          const sx = left + (((t * 0.6) % 1.3) - 0.15) * (head - left);
          const sh = c.createLinearGradient(sx - 30, 0, sx + 30, 0);
          sh.addColorStop(0, 'rgba(255,255,255,0)');
          sh.addColorStop(0.5, 'rgba(255,255,255,0.55)');
          sh.addColorStop(1, 'rgba(255,255,255,0)');
          c.save();
          roundRect(c, left, ty, head - left, th, th / 2);
          c.clip();
          c.fillStyle = sh;
          c.fillRect(sx - 30, ty, 60, th);
          c.restore();
        }
      } else if (unknown && !still) {
        roundRect(c, glow, ty, 60, th, th / 2);
        c.fillStyle = look.bar[look.bar.length - 1];
        c.globalAlpha = 0.6;
        c.fill();
        c.globalAlpha = 1;
      }

      // Things of the platform, born at the start and gone into the head.
      const pace = Math.max(0.35, Math.min(2.4, Math.log10(Math.max(sp, 1)) / 3)); // ~1 at 1 MB/s
      if (!still && !fin) {
        born += dt * (3 + pace * 3);
        while (born >= 1 && bits.length < 18) {
          born -= 1;
          bits.push({ x: left, y: 6 + Math.random() * (ty - 14), v: 0.7 + Math.random() * 0.6, s: 9 + Math.random() * 5, k: Math.floor(Math.random() * 1000) });
        }
      }
      // While the size is unknown they go into the moving glow.
      const target = unknown ? glow + 30 : Math.max(head, left + 30);
      for (let i = bits.length - 1; i >= 0; i -= 1) {
        const b = bits[i];
        b.x += (90 + 150 * pace) * b.v * dt;
        // They curve down into the head of the bar.
        const near = Math.max(0, Math.min(1, (b.x - (target - 90)) / 90));
        b.y += ((ty + th / 2) - b.y) * near * dt * 6;
        const fade = Math.min(1, (b.x - left) / 30) * (1 - near * 0.85);
        if (b.x >= target || fade <= 0.02) {
          bits.splice(i, 1);
          continue;
        }
        c.globalAlpha = fade * (light ? 0.85 : 0.95);
        look.draw(c, b.x, b.y, b.s * (1 - near * 0.5), b.k, t, look.bits[b.k % look.bits.length]);
      }
      c.globalAlpha = 1;

      // Saved: one short burst at the end of the bar.
      if (fin && !wasDone) burst = 0;
      wasDone = fin;
      if (burst >= 0 && !still) {
        burst += dt;
        const q = burst / 0.7;
        for (let i = 0; i < 12; i += 1) {
          const a = (i / 12) * TAU;
          const r = 6 + q * 26;
          c.globalAlpha = Math.max(0, 1 - q);
          c.fillStyle = look.bits[i % look.bits.length];
          c.beginPath();
          c.arc(right + Math.cos(a) * r * 0.6 - 4, ty + th / 2 + Math.sin(a) * r * 0.6, 2.4 * (1 - q) + 0.6, 0, TAU);
          c.fill();
        }
        c.globalAlpha = 1;
        if (q >= 1) burst = -1;
      }

      // Go on only while something moves.
      const moving = !still && (!fin || bits.length > 0 || burst >= 0 || Math.abs(goal - shown) > 0.05);
      if (moving && document.visibilityState === 'visible') raf = requestAnimationFrame(frame);
    };
    kick.current = () => {
      if (!raf) {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
    };
    kick.current();
    const ro = new ResizeObserver(() => kick.current());
    ro.observe(el);
    const vis = () => kick.current();
    document.addEventListener('visibilitychange', vis);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      document.removeEventListener('visibilitychange', vis);
    };
  }, [look, light]);

  // A new reading wakes the drawing up if it had stopped.
  useEffect(() => kick.current(), [pct, speed, done]);

  return (
    <div ref={box} className="md-flow" data-platform={platform ?? 'site'} data-testid="media-download-flow" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct === null ? undefined : Math.round(done ? 100 : pct)}>
      <canvas ref={canvas} style={{ width: '100%', height: H, display: 'block' }} />
    </div>
  );
};
