/**
 * NVT transition painter (r41) — overlay transition families (§23.4) rendered
 * on the Living Art fade canvas, above whichever renderer tier is active.
 * Every painter is time-based (progress 0..1), bounded and allocation-free;
 * low-tier devices get simplified variants automatically via the style→tier
 * mapping in the choreography consumer.
 *
 * Transitions never block the UI thread: they are ordinary per-frame paints.
 */
import { TAU, mulberry32, hexToRgb } from '../laUtils';
import type { NvtTransitionStyle } from './nvtTypes';
import { easeInOutCubic, ease } from './nvtMotion';

export interface TransitionPaintContext {
  g: CanvasRenderingContext2D;
  w: number;
  h: number;
  progress: number;
  /** scene accent (theme-aware) */
  accent: string;
  /** dark appearance flag */
  dark: boolean;
  /** governor tier — heavy styles simplify below medium */
  tier: 'high' | 'medium' | 'low';
  seed: number;
}

/** Fullscreen fill helper. */
function fill(g: CanvasRenderingContext2D, w: number, h: number, color: string): void {
  g.fillStyle = color;
  g.fillRect(0, 0, w, h);
}

/**
 * Paint the transition overlay. The overlay canvas sits above the scene;
 * painters draw at progress p ∈ [0,1] where p=0 is fully transparent (start)
 * and p=1 fully resolved (destination). Phase dips are bell-curved so the
 * overlay is strongest mid-transition and clears at both ends.
 */
export function paintTransition(c: TransitionPaintContext, style: NvtTransitionStyle): void {
  const { g, w, h } = c;
  const p = Math.min(1, Math.max(0, c.progress));
  // bell envelope: peaks mid-transition, zero at boundaries
  const bell = Math.sin(p * Math.PI);

  switch (style) {
    case 'dissolve': {
      // classic cinematic opacity dissolve (existing crossfade behaviour)
      fill(g, w, h, `rgba(2,6,18,${(bell * 0.55).toFixed(3)})`);
      break;
    }
    case 'veil': {
      // volumetric-looking particulate veil: layered drifting fog bands
      const rgb = hexToRgb(c.accent);
      const drift = p * 40;
      g.save();
      for (let i = 0; i < (c.tier === 'low' ? 3 : 5); i++) {
        const yBase = h * (0.15 + i * 0.16);
        const amp = h * 0.05 * (1 + i * 0.2);
        const a = bell * (0.16 - i * 0.02);
        g.fillStyle = `rgba(${rgb.r},${rgb.g},${rgb.b},${a.toFixed(3)})`;
        g.beginPath();
        g.moveTo(0, yBase + Math.sin(i * 2.1 + p * 3) * amp);
        for (let x = 0; x <= w; x += 24) {
          g.lineTo(x, yBase + Math.sin(x * 0.006 + i * 2.1 + p * 3.4) * amp - drift * (0.4 + i * 0.15));
        }
        g.lineTo(w, h);
        g.lineTo(0, h);
        g.closePath();
        g.fill();
      }
      g.restore();
      break;
    }
    case 'bloom-rise': {
      // light bloom rises and resolves — restrained, never a full white flash
      const peak = Math.pow(bell, 1.6);
      const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.72);
      rg.addColorStop(0, `rgba(255,244,224,${(peak * 0.42).toFixed(3)})`);
      rg.addColorStop(0.5, `rgba(190,214,255,${(peak * 0.22).toFixed(3)})`);
      rg.addColorStop(1, 'rgba(190,214,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, w, h);
      break;
    }
    case 'eclipse-wipe': {
      // dark disc sweeps across, then resolves — coherent with eclipse phases
      const dir = 1;
      const cx = w * (0.5 + dir * (p - 0.5) * 1.5);
      const r = Math.max(w, h) * 0.55 * (0.7 + 0.5 * bell);
      g.save();
      g.globalCompositeOperation = 'source-over';
      const eg = g.createRadialGradient(cx, h * 0.42, r * 0.55, cx, h * 0.42, r);
      eg.addColorStop(0, `rgba(1,2,6,${(bell * 0.85).toFixed(3)})`);
      eg.addColorStop(0.8, `rgba(1,2,6,${(bell * 0.5).toFixed(3)})`);
      eg.addColorStop(1, 'rgba(1,2,6,0)');
      g.fillStyle = eg;
      g.fillRect(0, 0, w, h);
      g.restore();
      break;
    }
    case 'starfield-reveal': {
      // stars gather, shine, disperse into the destination
      const rnd = mulberry32(c.seed + 77);
      const n = c.tier === 'low' ? 60 : 130;
      const peak = bell;
      g.save();
      g.globalCompositeOperation = 'lighter';
      for (let i = 0; i < n; i++) {
        const x = rnd() * w;
        const y = rnd() * h;
        const r = 0.6 + rnd() * 1.7;
        const tw = 0.4 + 0.6 * Math.sin(p * 9 + i * 1.7);
        g.fillStyle = `rgba(214,232,255,${(peak * tw * 0.7).toFixed(3)})`;
        g.beginPath();
        g.arc(x, y, r, 0, TAU);
        g.fill();
      }
      g.restore();
      break;
    }
    case 'ripple': {
      // a soft wave passage sweeps through the stage
      const cx = w * p * 1.4 - w * 0.2;
      g.save();
      g.globalCompositeOperation = 'screen';
      for (let i = 0; i < 3; i++) {
        const r = Math.max(w, h) * (0.12 + i * 0.1) + p * Math.max(w, h) * 0.3;
        g.strokeStyle = `rgba(170,214,255,${(bell * (0.24 - i * 0.06)).toFixed(3)})`;
        g.lineWidth = 14 - i * 4;
        g.beginPath();
        g.arc(cx, h * 0.45, r, 0, TAU);
        g.stroke();
      }
      g.restore();
      break;
    }
    case 'aurora-sweep': {
      // curtain sweep: vertical luminous bands glide across
      const bands = c.tier === 'low' ? 4 : 7;
      g.save();
      g.globalCompositeOperation = 'screen';
      for (let i = 0; i < bands; i++) {
        const t = (p * 1.35 + i / bands) % 1;
        const x = t * (w + 200) - 100;
        const bw = w * 0.12;
        const a = bell * 0.16 * (0.5 + 0.5 * Math.sin(i * 1.3 + p * 5));
        const lg = g.createLinearGradient(x - bw, 0, x + bw, 0);
        lg.addColorStop(0, 'rgba(110,240,190,0)');
        lg.addColorStop(0.5, `rgba(110,240,190,${a.toFixed(3)})`);
        lg.addColorStop(1, 'rgba(160,120,255,0)');
        g.fillStyle = lg;
        g.fillRect(x - bw, 0, bw * 2, h);
      }
      g.restore();
      break;
    }
    case 'portal': {
      // restrained geometric reveal original to NEXUS: concentric arcs open
      const t = easeInOutCubic(p);
      g.save();
      g.globalCompositeOperation = 'screen';
      const cx = w / 2;
      const cy = h / 2;
      for (let i = 0; i < 4; i++) {
        const rr = Math.max(w, h) * (0.16 + i * 0.12) * (0.4 + 0.8 * t);
        g.strokeStyle = `rgba(150,196,255,${(bell * (0.22 - i * 0.04)).toFixed(3)})`;
        g.lineWidth = 2.4;
        const a0 = t * TAU * (i % 2 === 0 ? 1 : -1) + i;
        g.beginPath();
        g.arc(cx, cy, rr, a0, a0 + Math.PI * (1.15 - i * 0.12));
        g.stroke();
      }
      g.restore();
      break;
    }
    default:
      fill(g, w, h, `rgba(2,6,18,${(bell * 0.5).toFixed(3)})`);
  }
}

/**
 * Per-scene entry/exit ease used by adapters when a phase transition also
 * re-weights scene elements (0..1 curve with soft shoulders).
 */
export function phaseEnvelope(p: number): number {
  return ease(p);
}
