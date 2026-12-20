/** Text that stays editable while it glows, stands out in 3D or shines like chrome: a Fabric
 *  Textbox that draws its effect under itself. And the styles NEXUS AI (or a preset) gives. */
import { Gradient, Shadow, Textbox, classRegistry, type TOptions, type TextboxProps } from 'fabric';
import { ensureFont, fontByName, FONTS } from './fonts';

export type Effect = 'none' | 'neon' | 'extrude' | 'chrome' | 'outline' | 'retro' | 'glitch' | 'emboss';
export interface Fx { effect: Effect; color: string; depth: number }

export interface TextStyle {
  font?: string;
  weight?: number;
  italic?: boolean;
  case?: 'upper' | 'none';
  letter_spacing?: number;
  fill?: { type?: 'solid' | 'linear'; colors?: string[]; angle?: number };
  stroke?: { color?: string; width?: number };
  shadow?: { color?: string; blur?: number; x?: number; y?: number; opacity?: number };
  effect?: Effect;
  effect_color?: string;
  depth?: number;
  background?: { type?: 'none' | 'solid' | 'linear'; colors?: string[] };
  why?: string;
}

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
const hex = (c: unknown, or: string) => (typeof c === 'string' && HEX.test(c.trim()) ? c.trim() : or);
const num = (v: unknown, lo: number, hi: number, or: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : or);
export const EFFECTS: Effect[] = ['none', 'neon', 'extrude', 'chrome', 'outline', 'retro', 'glitch', 'emboss'];

function rgba(c: string, a: number) {
  let h = c.replace('#', '');
  if (h.length === 3) h = h.split('').map((x) => x + x).join('');
  const n = parseInt(h, 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** A gradient that goes across the object at `angle` degrees, whatever its size. */
export function linear(colors: string[], angle = 90) {
  const a = ((angle - 90) * Math.PI) / 180;
  const dx = Math.cos(a) / 2, dy = Math.sin(a) / 2;
  return new Gradient({
    type: 'linear',
    gradientUnits: 'percentage',
    coords: { x1: 0.5 - dx, y1: 0.5 - dy, x2: 0.5 + dx, y2: 0.5 + dy },
    colorStops: colors.map((color, i) => ({ offset: colors.length === 1 ? 0 : i / (colors.length - 1), color })),
  });
}

export class FxText extends Textbox {
  static type = 'FxText';
  static customProperties = ['fx', 'layerName'];
  declare fx: Fx;
  declare layerName?: string;

  constructor(text: string, options?: TOptions<TextboxProps> & { fx?: Fx; layerName?: string }) {
    super(text, options);
    this.fx = options?.fx ?? { effect: 'none', color: '#ff2d95', depth: 0.12 };
    // Drawn straight on the poster: a cache would cut off the glow and the depth.
    this.objectCaching = false;
  }

  /** One copy of the text, as it is but with other paint. */
  private paintCopy(ctx: CanvasRenderingContext2D, fill: unknown, stroke: unknown = null, strokeWidth = 0) {
    const keep = { fill: this.fill, stroke: this.stroke, strokeWidth: this.strokeWidth };
    Object.assign(this, { fill, stroke, strokeWidth });
    super._render(ctx);
    Object.assign(this, keep);
  }

  _render(ctx: CanvasRenderingContext2D) {
    const fx = this.fx;
    if (!fx || fx.effect === 'none') {
      super._render(ctx);
      return;
    }
    const s = this.fontSize;
    const c = fx.color || '#ff2d95';
    ctx.save();
    // The object's own shadow is for the finished text, not for every copy under it.
    const shadow = [ctx.shadowColor, ctx.shadowBlur, ctx.shadowOffsetX, ctx.shadowOffsetY] as const;
    ctx.shadowColor = 'transparent';
    switch (fx.effect) {
      case 'neon':
        for (const [blur, a] of [[s * 0.9, 0.55], [s * 0.45, 0.8], [s * 0.18, 1]] as const) {
          ctx.shadowColor = rgba(c, a);
          ctx.shadowBlur = blur;
          this.paintCopy(ctx, c, c, s * 0.02);
        }
        ctx.shadowColor = 'transparent';
        break;
      case 'extrude':
      case 'retro': {
        const steps = Math.max(2, Math.min(60, Math.round(fx.depth * s)));
        for (let i = steps; i >= 1; i--) {
          ctx.save();
          ctx.translate(i * 0.75, i);
          const paint = fx.effect === 'retro' && i > steps * 0.55 ? '#1b0b3a' : c;
          this.paintCopy(ctx, paint, fx.effect === 'retro' ? paint : null, fx.effect === 'retro' ? s * 0.03 : 0);
          ctx.restore();
        }
        break;
      }
      case 'outline':
        this.paintCopy(ctx, c, c, s * 0.16);
        break;
      case 'glitch':
        ctx.globalCompositeOperation = 'screen';
        ctx.save();
        ctx.translate(-s * 0.045, 0);
        this.paintCopy(ctx, '#ff1f5a');
        ctx.restore();
        ctx.save();
        ctx.translate(s * 0.045, s * 0.01);
        this.paintCopy(ctx, '#00e5ff');
        ctx.restore();
        ctx.globalCompositeOperation = 'source-over';
        break;
      case 'emboss':
        ctx.save();
        ctx.translate(-s * 0.025, -s * 0.025);
        this.paintCopy(ctx, 'rgba(255,255,255,0.65)');
        ctx.restore();
        ctx.save();
        ctx.translate(s * 0.03, s * 0.03);
        this.paintCopy(ctx, 'rgba(0,0,0,0.5)');
        ctx.restore();
        break;
      case 'chrome':
        ctx.save();
        ctx.translate(0, s * 0.04);
        this.paintCopy(ctx, '#2b2f36', '#2b2f36', s * 0.05);
        ctx.restore();
        break;
    }
    [ctx.shadowColor, ctx.shadowBlur, ctx.shadowOffsetX, ctx.shadowOffsetY] = shadow;
    super._render(ctx);
    if (fx.effect === 'chrome') {
      // A thin light edge on top, as on polished metal.
      ctx.shadowColor = 'transparent';
      this.paintCopy(ctx, 'transparent', 'rgba(255,255,255,0.7)', Math.max(1, s * 0.012));
    }
    ctx.restore();
  }
}
classRegistry.setClass(FxText);

/** Puts a style on a text: font, weight, spacing, colours, outline, shadow, effect. */
export async function applyStyle(t: FxText, st: TextStyle): Promise<{ background?: TextStyle['background'] }> {
  const f = fontByName(st.font ?? t.fontFamily ?? FONTS[0].name);
  const weight = Math.round(num(st.weight, 100, 900, Number(t.fontWeight) || 700) / 100) * 100;
  const italic = !!st.italic;
  await ensureFont(f, weight, italic);
  const s = t.fontSize;
  const colors = (st.fill?.colors ?? []).map((c) => hex(c, '#ffffff')).slice(0, 4);
  const fill = colors.length > 1 && st.fill?.type === 'linear' ? linear(colors, num(st.fill?.angle, 0, 360, 90)) : colors[0] ?? (typeof t.fill === 'string' ? t.fill : '#ffffff');
  const sw = num(st.stroke?.width, 0, 0.12, 0) * s;
  const sh = st.shadow && num(st.shadow.opacity, 0, 1, 0.5) > 0 && (num(st.shadow.blur, 0, 0.6, 0) > 0 || st.shadow.x || st.shadow.y)
    ? new Shadow({ color: rgba(hex(st.shadow.color, '#000000'), num(st.shadow.opacity, 0, 1, 0.5)), blur: num(st.shadow.blur, 0, 0.6, 0.2) * s, offsetX: num(st.shadow.x, -0.2, 0.2, 0) * s, offsetY: num(st.shadow.y, -0.2, 0.3, 0.04) * s })
    : null;
  const effect = EFFECTS.includes(st.effect as Effect) ? (st.effect as Effect) : 'none';
  t.set({
    fontFamily: f.family,
    fontWeight: f.variable ? weight : 400,
    fontStyle: italic ? 'italic' : 'normal',
    charSpacing: Math.round(num(st.letter_spacing, -0.05, 0.6, 0) * 1000),
    fill,
    stroke: sw > 0 ? hex(st.stroke?.color, '#000000') : null,
    strokeWidth: sw,
    paintFirst: 'stroke',
    shadow: sh,
    text: st.case === 'upper' ? t.text.toUpperCase() : t.text,
  });
  t.fx = { effect, color: hex(st.effect_color, colors[0] ?? '#ff2d95'), depth: num(st.depth, 0, 0.4, 0.12) };
  t.initDimensions();
  t.setCoords();
  return { background: st.background };
}

/** Styles that work without any AI, one tap each. */
export const PRESETS: { name: string; style: TextStyle; bg?: string[] }[] = [
  { name: 'Neon', style: { font: 'Monoton', case: 'upper', letter_spacing: 0.08, fill: { type: 'solid', colors: ['#fff0fb'] }, effect: 'neon', effect_color: '#ff2d95' }, bg: ['#0b0520', '#1d0b3a'] },
  { name: 'Synthwave', style: { font: 'Audiowide', case: 'upper', fill: { type: 'linear', colors: ['#ffe66d', '#ff6ec7', '#7b2ff7'], angle: 180 }, effect: 'retro', effect_color: '#ff2d95', depth: 0.1, letter_spacing: 0.05 }, bg: ['#120428', '#3b0a57'] },
  { name: '3D Pop', style: { font: 'Archivo Black', case: 'upper', fill: { type: 'solid', colors: ['#ffd60a'] }, effect: 'extrude', effect_color: '#c2410c', depth: 0.14, stroke: { color: '#111111', width: 0.03 } } },
  { name: 'Chrome', style: { font: 'Orbitron', weight: 900, case: 'upper', letter_spacing: 0.06, fill: { type: 'linear', colors: ['#ffffff', '#9aa3ad', '#e9edf2', '#5b636d'], angle: 180 }, effect: 'chrome' }, bg: ['#0d1117', '#2a313c'] },
  { name: 'Luxury', style: { font: 'Cinzel', weight: 600, case: 'upper', letter_spacing: 0.32, fill: { type: 'linear', colors: ['#f7e7b0', '#c9a24a', '#f3dc91'], angle: 135 } }, bg: ['#0f0f10', '#1d1b16'] },
  { name: 'Editorial', style: { font: 'Playfair Display', weight: 800, italic: true, fill: { type: 'solid', colors: ['#111111'] }, letter_spacing: -0.02 }, bg: ['#f4efe6'] },
  { name: 'Minimal', style: { font: 'Outfit', weight: 300, case: 'upper', letter_spacing: 0.4, fill: { type: 'solid', colors: ['#ffffff'] } } },
  { name: 'Brutal', style: { font: 'Anton', case: 'upper', letter_spacing: 0.01, fill: { type: 'solid', colors: ['#111111'] }, effect: 'outline', effect_color: '#ff3b30' }, bg: ['#ffe600'] },
  { name: 'Glitch', style: { font: 'Space Grotesk', weight: 700, case: 'upper', fill: { type: 'solid', colors: ['#ffffff'] }, effect: 'glitch' }, bg: ['#050505'] },
  { name: 'Script', style: { font: 'Great Vibes', fill: { type: 'linear', colors: ['#ff9a9e', '#fad0c4'], angle: 90 }, shadow: { color: '#000000', blur: 0.12, y: 0.04, opacity: 0.35 } } },
  { name: 'Comic', style: { font: 'Bungee', case: 'upper', fill: { type: 'solid', colors: ['#ffffff'] }, stroke: { color: '#111111', width: 0.06 }, effect: 'extrude', effect_color: '#111111', depth: 0.06 }, bg: ['#00c2ff'] },
  { name: 'Emboss', style: { font: 'Alfa Slab One', fill: { type: 'solid', colors: ['#c8ccd2'] }, effect: 'emboss' }, bg: ['#c8ccd2'] },
];
