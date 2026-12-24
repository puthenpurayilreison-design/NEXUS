/** Image Editor › Photo: the picture while one works on it. The same arithmetic as application/backend/nexus-core/src/photo.rs, on the graphics
 *  card, so that it follows the slider at once; `qa/photo.mjs` holds the two against each other. */
import type { Full } from './edit';

const FRAG = `#version 300 es
precision highp float; precision highp int; precision highp sampler2D;
in vec2 q; out vec4 o;
uniform sampler2D photo, around; uniform ivec2 aSize;
uniform vec2 whole; uniform float angle; uniform vec4 crop; uniform int turn; uniform bvec2 flip;
uniform vec4 view; uniform bool framing, plain;
uniform float ev, ct, hi, sh, wh, bl, temp, tint, sat, vib, cla, shp, vig, gra, fad; uniform vec4 mono, low, high;
const vec3 LUMA = vec3(.2126, .7152, .0722);
vec3 lin(vec3 c) { return mix(c / 12.92, pow((max(c, 0.) + .055) / 1.055, vec3(2.4)), step(.04045, c)); }
vec3 cod(vec3 l) { return mix(l * 12.92, 1.055 * pow(max(l, 0.), vec3(1. / 2.4)) - .055, step(.0031308, l)); }
const float KNEE = .6;
vec3 shoulder(vec3 x, float most) { if (most <= 1.) return x; vec3 t = max(x - KNEE, 0.); return mix(x, KNEE + t / (1. + t * (1. / (1. - KNEE) - 1. / (most - KNEE))), step(KNEE, x)); }
float tone(float x) {
  float y = 1. - x;
  x += sh * (sh > 0. ? 1.2 : .9) * x * y * y + hi * (hi < 0. ? 1.2 : .9) * x * x * y;
  x += ct * 1.8 * (x - .5) * x * (1. - x);
  y = 1. - x;
  return x + wh * .22 * x * x * x + bl * .22 * y * y * y;
}
float hash(ivec2 p) { uint h = uint(p.x) * 374761393u + uint(p.y) * 668265263u; h = (h ^ (h >> 13)) * 1274126177u; h ^= h >> 16; return float(h & 65535u) / 65535.; }
/** From the turned photo to the file: mirrored back, then turned back. */
vec2 back(vec2 t) {
  if (flip.y) t.y = 1. - t.y;
  if (flip.x) t.x = 1. - t.x;
  return turn == 1 ? vec2(t.y, 1. - t.x) : turn == 2 ? 1. - t : turn == 3 ? vec2(1. - t.y, t.x) : t;
}
vec2 ab(vec2 s) {
  vec2 p = clamp(s * vec2(aSize) - .5, vec2(0.), vec2(aSize) - 1.); ivec2 i = ivec2(p), j = min(i + 1, aSize - 1); vec2 f = p - vec2(i);
  return mix(mix(texelFetch(around, i, 0).rg, texelFetch(around, ivec2(j.x, i.y), 0).rg, f.x), mix(texelFetch(around, ivec2(i.x, j.y), 0).rg, texelFetch(around, j, 0).rg, f.x), f.y);
}
void main() {
  // Where this point is in the crop (u) and in the turned photo (t).
  float a = radians(angle), s = sin(a), k = cos(a); mat2 R = mat2(k, s, -s, k); vec2 cs = crop.zw * whole, u, t;
  if (framing) { vec2 v = (q - .5) * view.zw + view.xy; t = .5 + (R * v) / whole; vec2 d = transpose(R) * ((t - crop.xy) * whole); u = d / cs + .5; }
  else { u = view.xy + q * view.zw; t = crop.xy + (R * ((u - .5) * cs)) / whole; }
  if (t.x < 0. || t.y < 0. || t.x > 1. || t.y > 1.) { if (framing) { o = vec4(0.); return; } t = clamp(t, 0., 1.); }
  vec2 f = back(t); vec4 px = texture(photo, f); vec3 c = px.rgb;
  float len = max(cs.x, cs.y);
  if (!plain) {
    float base; { vec2 g = ab(f); base = clamp(g.x * dot(c, LUMA) + g.y, 0., 1.); }
    if (shp > 0.) {
      vec2 r = vec2(len / 1400.) / whole; vec3 n = vec3(0.);
      n += texture(photo, back(t + r * vec2(1., 0.))).rgb + texture(photo, back(t - r * vec2(1., 0.))).rgb + texture(photo, back(t + r * vec2(0., 1.))).rgb + texture(photo, back(t - r * vec2(0., 1.))).rgb;
      n += texture(photo, back(t + r * .7)).rgb + texture(photo, back(t - r * .7)).rgb + texture(photo, back(t + r * vec2(.7, -.7))).rgb + texture(photo, back(t + r * vec2(-.7, .7))).rgb;
      c = clamp(c + shp * 1.4 * (c - n / 8.), 0., 1.);
    }
    float light = exp2(ev * 2.5); vec3 raw = vec3(exp2(.5 * temp), exp2(-.35 * tint), exp2(-.5 * temp)), gain = raw / dot(raw, LUMA) * light;
    c = shoulder(cod(lin(c) * gain), cod(vec3(max(gain.r, max(gain.g, gain.b)))).r);
    float l = dot(c, LUMA), b = shoulder(cod(lin(vec3(base)) * light), cod(vec3(light)).r).r;
    float to = max(tone(b) + (l - b) * (1. + cla * .9), 0.);
    c *= min((to + .01) / (l + .01), 4.);
    float top = max(c.r, max(c.g, c.b));
    if (top > 1.) { float y = min(to, 1.); c = y + (c - y) * (top - y > .0001 ? (1. - y) / (top - y) : 0.); }
    float y = dot(c, LUMA), sa = max(c.r, max(c.g, c.b)) - min(c.r, min(c.g, c.b));
    c = clamp(y + (c - y) * max(1. + sat + vib * (1. - sa), 0.), 0., 1.);
    c = mix(c, vec3(clamp(dot(c, mono.rgb), 0., 1.)), mono.a);
    y = dot(c, LUMA);
    c = c * (1. - .2 * fad) + .11 * fad + (low.rgb - .5) * low.a * .5 * (1. - y) * (1. - y) + (high.rgb - .5) * high.a * .5 * y * y;
    if (vig != 0.) { float w = smoothstep(.35, 1.05, length((u - .5) * 2.) / 1.41421356); c = vig < 0. ? c * (1. + vig * .85 * w) : c + (1. - c) * vig * .7 * w; }
    if (gra > 0.) { vec2 g = u * cs / len * 1400.; ivec2 i = ivec2(floor(g)); vec2 z = fract(g); float n = mix(mix(hash(i), hash(i + ivec2(1, 0)), z.x), mix(hash(i + ivec2(0, 1)), hash(i + 1), z.x), z.y); c += (n - .5) * gra * .22 * (1. - .5 * abs(2. * y - 1.)); }
  }
  o = vec4(clamp(c, 0., 1.) * px.a, px.a);
}`;
const VERT = `#version 300 es
out vec2 q; void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); q = vec2(p.x, 1. - p.y); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

export interface Source { image: ImageBitmap; around: { w: number; h: number; data: Float32Array }; w: number; h: number }
/** `frame`: the whole photo behind the crop, set straight, `view` in points of the photo around its middle. Else only the crop, `view` a part of it. */
export interface Shot { full: Full; plain?: boolean; frame?: boolean; view?: [number, number, number, number] }
const NAMES: Record<string, keyof Full> = { ev: 'exposure', ct: 'contrast', hi: 'highlights', sh: 'shadows', wh: 'whites', bl: 'blacks', temp: 'temperature', tint: 'tint', sat: 'saturation', vib: 'vibrance', cla: 'clarity', shp: 'sharpen', vig: 'vignette', gra: 'grain', fad: 'fade' };

export class Painter {
  private gl: WebGL2RenderingContext;
  private at = new Map<string, WebGLUniformLocation | null>();
  private photo: WebGLTexture;
  private around: WebGLTexture;
  private small: { fb: WebGLFramebuffer; tex: WebGLTexture; w: number; h: number } | null = null;
  private src: Source | null = null;
  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { alpha: true, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, powerPreference: 'high-performance' });
    if (!gl) throw new Error('This computer cannot draw the preview (WebGL 2 is missing).');
    this.gl = gl;
    const make = (kind: number, text: string) => { const s = gl.createShader(kind)!; gl.shaderSource(s, text); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader'); return s; };
    const p = gl.createProgram()!;
    gl.attachShader(p, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p) ?? 'program');
    gl.useProgram(p);
    gl.bindVertexArray(gl.createVertexArray());
    for (const n of ['photo', 'around', 'aSize', 'whole', 'angle', 'crop', 'turn', 'flip', 'view', 'framing', 'plain', 'mono', 'low', 'high', ...Object.keys(NAMES)]) this.at.set(n, gl.getUniformLocation(p, n));
    this.photo = gl.createTexture()!; this.around = gl.createTexture()!;
    gl.uniform1i(this.at.get('photo')!, 0); gl.uniform1i(this.at.get('around')!, 1);
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
  }
  /** The photo as it is in the file, before any turn. */
  get size(): [number, number] { return [this.src?.w ?? 1, this.src?.h ?? 1]; }
  get lost(): boolean { return this.gl.isContextLost(); }
  load(s: Source): void {
    const gl = this.gl;
    if (this.src === s) return;
    this.src = s;
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.photo);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, s.image);
    gl.generateMipmap(gl.TEXTURE_2D);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.around);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG32F, s.around.w, s.around.h, 0, gl.RG, gl.FLOAT, s.around.data);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.NEAREST], [gl.TEXTURE_MAG_FILTER, gl.NEAREST], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    gl.uniform2i(this.at.get('aSize')!, s.around.w, s.around.h);
  }
  private paint(shot: Shot): void {
    const gl = this.gl, s = this.src!, f = shot.full, u = (n: string) => this.at.get(n)!, [w, h] = f.turn % 2 ? [s.h, s.w] : [s.w, s.h];
    gl.uniform2f(u('whole'), w, h); gl.uniform1f(u('angle'), f.angle); gl.uniform4fv(u('crop'), f.crop ?? [0.5, 0.5, 1, 1]);
    gl.uniform1i(u('turn'), f.turn); gl.uniform2i(u('flip'), Number(f.flip_x), Number(f.flip_y));
    gl.uniform4fv(u('view'), shot.view ?? [0, 0, 1, 1]); gl.uniform1i(u('framing'), Number(Boolean(shot.frame))); gl.uniform1i(u('plain'), Number(Boolean(shot.plain)));
    for (const [n, k] of Object.entries(NAMES)) gl.uniform1f(u(n), f[k] as number);
    gl.uniform4fv(u('mono'), f.mono); gl.uniform4fv(u('low'), f.low); gl.uniform4fv(u('high'), f.high);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  draw(shot: Shot, w: number, h: number): void {
    if (!this.src || this.lost) return;
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, null);
    this.gl.viewport(0, 0, w, h);
    this.paint(shot);
  }
  /** A small one, as numbers: for the pictures of the filters and for the curve of the light. */
  read(shot: Shot, w: number, h: number): ImageData | null {
    const gl = this.gl;
    if (!this.src || this.lost) return null;
    if (!this.small || this.small.w !== w || this.small.h !== h) {
      if (this.small) { gl.deleteFramebuffer(this.small.fb); gl.deleteTexture(this.small.tex); }
      const tex = gl.createTexture()!, fb = gl.createFramebuffer()!;
      gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, tex); gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA8, w, h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.small = { fb, tex, w, h };
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.small.fb);
    gl.viewport(0, 0, w, h);
    this.paint(shot);
    const flat = new Uint8Array(w * h * 4), out = new ImageData(w, h);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, flat);
    // The card counts its lines from below.
    for (let y = 0; y < h; y += 1) out.data.set(flat.subarray((h - 1 - y) * w * 4, (h - y) * w * 4), y * w * 4);
    return out;
  }
  close(): void { this.src = null; this.gl.getExtension('WEBGL_lose_context')?.loseContext(); }
}
