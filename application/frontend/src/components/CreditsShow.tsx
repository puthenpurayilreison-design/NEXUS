import React, { useEffect, useRef, useState } from 'react';
import { CreditsDots } from './CreditsDots';
import type { Call } from './CreditsFace';
import { useFrameLoop } from './motionKit';

/**
 * The film behind the credits: 26 000 lights, placed by the graphics chip. The
 * same lights play every part. They come out of the dark and write the name,
 * which turns solid; they gather around the two marks, burst when these meet
 * and run on as one endless ribbon; at the end they are the sky.
 *
 * Where a light is depends only on its number and the time, so nothing is
 * stored, nothing can drift, and a slow computer sees the same film.
 */
export type Act = 'name' | 'pair' | 'cast';

const N = 26000;
/** Seconds into the second part at which the two marks touch. */
export const MEETING = 1.5;
/** Centre of the action, as a share of the height. */
const WORD_Y = 0.46;

const LIGHTS = /* glsl */ `#version 300 es
precision highp float;
layout(location = 0) in vec4 a;   // four numbers between 0 and 1, the light's own
layout(location = 1) in vec2 word; // its place in the name, in pixels
uniform vec2 size; uniform float dpr, now, t, from, to, gold; uniform vec2 hand;
uniform vec4 call; uniform float burst; // an icon the hand is near: where, how large, how much; and a press
out vec3 tint; out float power;
const float TAU = 6.2831853;

// Places: 0 the dark, 1 the name, 2 around the marks, 3 the ribbon, 4 the sky
vec3 place(float p, float side) {
  vec2 mid = size * 0.5;
  if (p < 0.5) { float u = a.x * TAU; float r = max(size.x, size.y) * (0.35 + a.y * 0.75); return vec3(mid + vec2(cos(u), sin(u)) * r, (a.z - 0.3) * 900.0); }
  if (p < 1.5) return vec3(word + vec2(sin(now * 1.2 + a.x * 40.0), cos(now * 1.1 + a.y * 40.0)) * 0.7, (a.z - 0.5) * 10.0);
  float cy = size.y * 0.42;
  if (p < 2.5) {
    float near = clamp(t / ${MEETING.toFixed(1)}, 0.0, 1.0); near *= near;
    float ring = floor(a.z * 3.0); float r = 92.0 + ring * 17.0 + (a.y - 0.5) * 9.0;
    float u = a.x * TAU + now * (1.9 - ring * 0.35) * side; float tilt = 0.35 + ring * 0.55 + now * 0.25;
    vec3 q = vec3(cos(u) * r, sin(u) * r * cos(tilt), sin(u) * r * sin(tilt)); float s = sin(ring * 1.1 + 0.5 * side), c = cos(ring * 1.1 + 0.5 * side);
    q.xy = mat2(c, s, -s, c) * q.xy;
    return vec3(mid.x + side * min(size.x * 0.27, 250.0) * (1.0 - near * 0.5), cy, 0.0) + q;
  }
  if (p < 3.5) {
    float u = a.x * TAU + now * 0.5 * (0.85 + a.w * 0.3); float k = 1.0 + sin(u) * sin(u);
    float wide = min(size.x * 0.385, 350.0), tall = min(size.y * 0.44, 205.0);
    float turn = u + now * 0.6; float off = (a.y - 0.5) * (a.z < 0.14 ? 74.0 : 30.0);
    vec3 q = vec3(cos(u) / k * wide, sin(u) * cos(u) / k * tall, sin(u) * 90.0) + vec3(sin(turn) * off * 0.4, cos(turn) * off, sin(turn) * off);
    float lean = sin(now * 0.35) * 0.16; q.xy = mat2(cos(lean * 0.35), sin(lean * 0.35), -sin(lean * 0.35), cos(lean * 0.35)) * q.xy;
    return vec3(mid.x, cy, 0.0) + q;
  }
  float far = 0.25 + a.w * 0.75;
  return vec3((fract(a.x + now * 0.0045 * far) * 1.12 - 0.06) * size.x, (a.y * 1.08 - 0.04) * size.y + sin(now * 0.4 + a.z * 50.0) * 9.0, (far - 0.6) * 500.0);
}

void main() {
  float side = fract(a.x * 4099.0) < 0.5 ? -1.0 : 1.0;
  float since = to > 2.5 && to < 3.5 ? t - ${MEETING.toFixed(1)} : t;
  float wait = to < 1.5 ? a.z * 0.85 : a.z * 0.45; float lasts = to < 1.5 ? 1.15 : to > 3.5 ? 1.6 : 1.0;
  float k = clamp((since - wait) / lasts, 0.0, 1.0); k = k * k * k * (k * (k * 6.0 - 15.0) + 10.0);
  vec3 A = place(from, side), B = place(to, side); vec3 p = mix(A, B, k);
  float way = sin(k * 3.14159);
  vec2 d = B.xy - A.xy; p.xy += vec2(-d.y, d.x) * way * (a.w - 0.5) * 0.5; p.z += way * (a.y - 0.4) * 260.0;
  if (to > 2.5 && to < 3.5 && since > 0.0) {
    // The burst: out fast, then caught by the ribbon.
    float u = a.x * TAU * 13.0; float f = since * exp(-2.7 * since) * 2.7182 * 2.7; float r = (0.2 + a.y * a.y) * min(size.x, 1300.0) * 0.42;
    p.xy += vec2(cos(u), sin(u) * 0.82) * f * r * (1.0 - k); p.z += f * (a.w - 0.35) * 420.0 * (1.0 - k);
  }
  // A part of the lights, unseen in the sky, gathers around the icon under the hand.
  float own2 = to > 3.5 && a.z > 0.16 && a.z < 0.22 ? call.w * k : 0.0;
  if (own2 > 0.0) {
    float u = a.x * TAU + now * (1.5 + a.y * 1.1) * side; float hit = burst * exp(-3.4 * burst) * 9.2;
    float r = call.z * (1.62 + (a.y - 0.5) * 0.2) + hit * (14.0 + 80.0 * a.w); float flat2 = mix(0.4, 1.0, min(1.0, hit)); float tip = side * 0.62;
    vec2 q = vec2(cos(u) * r, sin(u) * r * flat2); q = mat2(cos(tip), sin(tip), -sin(tip), cos(tip)) * q;
    p = mix(p, vec3(call.xy + q, 0.0), own2);
  }
  float depth = 900.0 / (900.0 - clamp(p.z, -700.0, 560.0));
  vec2 c = size * 0.5; p.xy = c + (p.xy - c) * mix(1.0, depth, to < 1.5 ? way : 1.0) + hand * (depth - 0.72) * 26.0;
  float flow = p.x / size.x;
  vec3 cold = mix(vec3(0.20, 0.45, 1.0), vec3(0.52, 0.84, 1.0), a.w), warm = mix(vec3(0.70, 0.42, 1.0), vec3(1.0, 0.66, 0.46), a.w);
  vec3 named = mix(mix(cold, vec3(0.62, 0.55, 1.0), smoothstep(0.25, 0.6, flow)), warm, smoothstep(0.55, 0.85, flow));
  tint = mix(side < 0.0 ? cold : warm, named, to < 1.5 ? k : to > 3.5 ? 0.0 : (1.0 - k) * (from < 1.5 ? 1.0 : 0.0));
  tint = mix(tint, mix(vec3(0.72, 0.50, 0.16), vec3(1.0, 0.86, 0.56), a.w), gold);
  float own = 0.35 + a.y * 0.65; float s = 1.5 + a.w * 1.5;
  power = own;
  if (to < 1.5) { power *= mix(0.75, 0.9, k); power *= 1.0 - 0.72 * smoothstep(1.9, 2.8, t) * (a.z < 0.9 ? 1.0 : 0.0); }
  else if (to < 2.5) { power *= mix(0.8, 0.42, k); s *= 1.05; }
  else if (to < 3.5) {
    // Two bright heads run along the ribbon with a tail behind them.
    float u = fract(a.x + now * 0.0796 * (0.85 + a.w * 0.3) - now * 0.26 + (side > 0.0 ? 0.5 : 0.0)); float head = pow(u, 9.0);
    power *= mix(0.7, 0.13 + head * 0.95, k); s *= mix(1.15, 0.9 + head * 1.2, k); tint = mix(tint, vec3(1.0), head * 0.55 * k);
    power += exp(-since * 5.0) * step(0.0, since) * 0.6;
  } else { float keep = step(a.z, 0.16); power *= mix(0.34, keep * (0.22 + 0.5 * a.w) * (0.55 + 0.45 * sin(now * (0.6 + a.y) + a.x * 90.0)), k); s *= mix(1.0, 0.9 + a.w * 0.7, k); }
  if (own2 > 0.0) { power = max(power, own2 * (0.2 + 0.6 * pow(fract(a.x * 2.0 + now * 0.35 * side), 4.0))); s = mix(s, 1.2 + a.w * 1.1, own2); tint = mix(tint, side < 0.0 ? cold : warm , own2 * (1.0 - gold)); }
  s += way * 0.9; s *= clamp(depth, 0.5, 2.6);
  gl_Position = vec4(p.x / size.x * 2.0 - 1.0, 1.0 - p.y / size.y * 2.0, 0.0, 1.0);
  gl_PointSize = s * 3.0 * dpr;
}`;
const LIGHT = /* glsl */ `#version 300 es
precision mediump float; in vec3 tint; in float power; out vec4 o;
void main() { float d = length(gl_PointCoord - 0.5) * 2.0; if (d > 1.0) discard; float core = smoothstep(0.42, 0.12, d), halo = (1.0 - d) * (1.0 - d) * 0.22; o = vec4((tint + core * 0.35) * (core + halo) * power, 0.0); }`;

/** The name as solid, lit glass, exactly where the lights wrote it. */
const FULL = `#version 300 es
in vec2 corner; out vec2 uv; void main() { uv = corner * 0.5 + 0.5; uv.y = 1.0 - uv.y; gl_Position = vec4(corner, 0.0, 1.0); }`;
const GLASS = /* glsl */ `#version 300 es
precision mediump float; in vec2 uv; out vec4 o; uniform sampler2D mask; uniform float solid, sweep, gold; uniform vec2 size, hand;
void main() {
  float m = texture(mask, uv).a; if (m < 0.004) { o = vec4(0.0); return; }
  vec2 px = 1.6 / size; float up = texture(mask, uv - vec2(0.0, px.y * 1.4)).a, lf = texture(mask, uv - vec2(px.x * 1.4, 0.0)).a, dn = texture(mask, uv + vec2(0.0, px.y * 1.4)).a;
  float x = uv.x; vec3 c = mix(mix(vec3(0.42, 0.74, 1.0), vec3(0.58, 0.56, 1.0), smoothstep(0.22, 0.52, x)), mix(vec3(0.80, 0.58, 1.0), vec3(1.0, 0.72, 0.56), smoothstep(0.62, 0.84, x)), smoothstep(0.44, 0.72, x));
  c = mix(c, mix(vec3(0.94, 0.78, 0.42), vec3(0.72, 0.52, 0.2), smoothstep(0.3, 0.8, uv.y)), gold);
  float high = smoothstep(0.60, 0.32, uv.y); c = mix(c * 0.72, mix(c, vec3(1.0), 0.45), high);
  float edge = clamp((m - up) + (m - lf) * 0.6, 0.0, 1.0); c += edge * 0.75; c -= clamp(m - dn, 0.0, 1.0) * 0.22;
  float at = uv.x + (uv.y - 0.46) * 0.35 - hand.x * 0.02; float band = exp(-pow((at - sweep) * 9.0, 2.0)); c += band * vec3(0.85, 0.9, 1.0) * (1.0 - gold * 0.35);
  o = vec4(clamp(c, 0.0, 1.0) * m, m) * solid;
}`;

const random = (seed: number) => () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};

/** The name drawn once: as a picture for the glass, and as places for the lights. */
function writeName(w: number, h: number): { picture: HTMLCanvasElement; places: Float32Array } {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  const x = c.getContext('2d', { willReadFrequently: true })!;
  const size = Math.min(w * 0.19, h * 0.3);
  x.font = `800 ${size}px 'Inter Variable', 'Segoe UI', system-ui, sans-serif`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  (x as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = `${size * 0.1}px`;
  x.fillStyle = '#fff';
  x.fillText('NEXUS', w / 2 + size * 0.05, h * WORD_Y);
  const d = x.getImageData(0, 0, c.width, c.height).data;
  const hits: number[] = [];
  for (let py = 0; py < c.height; py += 2) for (let px = 0; px < c.width; px += 2) if (d[(py * c.width + px) * 4 + 3] > 120) hits.push(px, py);
  const places = new Float32Array(N * 2);
  const r = random(7);
  const n = hits.length / 2;
  for (let i = 0; i < N; i += 1) {
    const k = n ? Math.floor(r() * n) * 2 : 0;
    places[i * 2] = n ? hits[k] + r() * 2 : w / 2;
    places[i * 2 + 1] = n ? hits[k + 1] + r() * 2 : h / 2;
  }
  return { picture: c, places };
}

interface Stage {
  draw(v: { w: number; h: number; d: number; now: number; t: number; from: number; to: number; solid: number; sweep: number; hx: number; hy: number; gold: number; call: [number, number, number, number]; burst: number }): void;
  end(): void;
}

function open(canvas: HTMLCanvasElement): Stage | null {
  const g = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: 'low-power' });
  if (!g) return null;
  const program = (vs: string, fs: string) => {
    const p = g.createProgram()!;
    for (const [kind, text] of [[g.VERTEX_SHADER, vs], [g.FRAGMENT_SHADER, fs]] as const) {
      const s = g.createShader(kind)!;
      g.shaderSource(s, text);
      g.compileShader(s);
      if (!g.getShaderParameter(s, g.COMPILE_STATUS)) throw new Error(g.getShaderInfoLog(s) ?? 'shader');
      g.attachShader(p, s);
    }
    g.linkProgram(p);
    if (!g.getProgramParameter(p, g.LINK_STATUS)) throw new Error(g.getProgramInfoLog(p) ?? 'program');
    return p;
  };
  let lights: WebGLProgram;
  let glass: WebGLProgram;
  try {
    lights = program(LIGHTS, LIGHT);
    glass = program(FULL, GLASS);
  } catch (e) {
    console.warn('credits: drawn with fewer lights', e);
    return null;
  }
  const places = new Map<string, WebGLUniformLocation | null>();
  const u = (p: WebGLProgram, name: string) => {
    const key = `${p === lights ? 'l' : 'g'}${name}`;
    if (!places.has(key)) places.set(key, g.getUniformLocation(p, name));
    return places.get(key) ?? null;
  };
  const own = new Float32Array(N * 4);
  const r = random(42);
  for (let i = 0; i < own.length; i += 1) own[i] = r();
  const cloud = g.createVertexArray();
  g.bindVertexArray(cloud);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, own, g.STATIC_DRAW);
  g.enableVertexAttribArray(0);
  g.vertexAttribPointer(0, 4, g.FLOAT, false, 0, 0);
  const words = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, words);
  g.enableVertexAttribArray(1);
  g.vertexAttribPointer(1, 2, g.FLOAT, false, 0, 0);
  const sheet = g.createVertexArray();
  g.bindVertexArray(sheet);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), g.STATIC_DRAW);
  const corner = g.getAttribLocation(glass, 'corner');
  g.enableVertexAttribArray(corner);
  g.vertexAttribPointer(corner, 2, g.FLOAT, false, 0, 0);
  const mask = g.createTexture();
  let size = '';
  return {
    draw(v) {
      const key = `${v.w}x${v.h}x${v.d}`;
      if (key !== size) {
        size = key;
        canvas.width = Math.round(v.w * v.d);
        canvas.height = Math.round(v.h * v.d);
        const name = writeName(v.w, v.h);
        g.bindBuffer(g.ARRAY_BUFFER, words);
        g.bufferData(g.ARRAY_BUFFER, name.places, g.STATIC_DRAW);
        g.bindTexture(g.TEXTURE_2D, mask);
        g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, name.picture);
        for (const [k, x] of [[g.TEXTURE_MIN_FILTER, g.LINEAR], [g.TEXTURE_MAG_FILTER, g.LINEAR], [g.TEXTURE_WRAP_S, g.CLAMP_TO_EDGE], [g.TEXTURE_WRAP_T, g.CLAMP_TO_EDGE]]) g.texParameteri(g.TEXTURE_2D, k, x);
      }
      g.viewport(0, 0, canvas.width, canvas.height);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.enable(g.BLEND);
      if (v.solid > 0.004) {
        g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);
        g.useProgram(glass);
        g.bindVertexArray(sheet);
        g.uniform1f(u(glass, 'solid'), v.solid);
        g.uniform1f(u(glass, 'sweep'), v.sweep);
        g.uniform1f(u(glass, 'gold'), v.gold);
        g.uniform2f(u(glass, 'size'), v.w, v.h);
        g.uniform2f(u(glass, 'hand'), v.hx, v.hy);
        g.drawArrays(g.TRIANGLES, 0, 3);
      }
      g.blendFunc(g.ONE, g.ONE);
      g.useProgram(lights);
      g.bindVertexArray(cloud);
      g.uniform2f(u(lights, 'size'), v.w, v.h);
      g.uniform2f(u(lights, 'hand'), v.hx, v.hy);
      g.uniform4f(u(lights, 'call'), ...v.call);
      for (const [k, x] of [['burst', v.burst], ['dpr', v.d], ['now', v.now], ['t', v.t], ['from', v.from], ['to', v.to], ['gold', v.gold]] as const) g.uniform1f(u(lights, k), x);
      g.drawArrays(g.POINTS, 0, N);
    },
    end() {
      g.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}

const PLACE: Record<Act, number> = { name: 1, pair: 2, cast: 4 };

export const CreditsShow: React.FC<{ act: Act; gold: boolean; call: React.MutableRefObject<Call> }> = ({ act, gold, call }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const stage = useRef<Stage | null>(null);
  const [simple, setSimple] = useState(false);
  const want = useRef(act);
  want.current = act;
  const s = useRef({ act: null as Act | null, from: 0, begin: 0, born: 0, last: 0, solid: 0, hx: 0, hy: 0, wx: 0, wy: 0, cx: 0, cy: 0, cr: 0, cp: 0 });

  useEffect(() => {
    const el = canvas.current;
    if (!el) return undefined;
    stage.current = open(el);
    if (!stage.current) setSimple(true);
    const lost = () => setSimple(true);
    el.addEventListener('webglcontextlost', lost);
    const move = (e: PointerEvent) => {
      s.current.wx = (e.clientX / window.innerWidth) * 2 - 1;
      s.current.wy = (e.clientY / window.innerHeight) * 2 - 1;
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => {
      el.removeEventListener('webglcontextlost', lost);
      window.removeEventListener('pointermove', move);
      stage.current?.end();
      stage.current = null;
    };
  }, []);

  useFrameLoop(
    canvas,
    (ms) => {
      const el = canvas.current;
      const q = s.current;
      if (!el || !stage.current || !el.clientWidth) return;
      if (!q.born) q.born = ms;
      if (q.act !== want.current) {
        // The film can be moved by hand: go on from where the lights are now.
        const t = (ms - q.begin) / 1000;
        q.from = q.act === null ? 0 : q.act === 'pair' && t > MEETING ? 3 : PLACE[q.act];
        q.act = want.current;
        q.begin = ms;
      }
      const t = (ms - q.begin) / 1000;
      const dt = Math.min(0.05, q.last ? (ms - q.last) / 1000 : 0.016);
      q.last = ms;
      const joined = q.act === 'pair' && t >= MEETING;
      q.solid += ((q.act === 'name' && t > 1.75 ? 1 : 0) - q.solid) * (1 - Math.exp(-(q.act === 'name' ? 4 : 9) * dt));
      q.hx += (q.wx - q.hx) * (1 - Math.exp(-3 * dt));
      q.hy += (q.wy - q.hy) * (1 - Math.exp(-3 * dt));
      const c = call.current;
      const glide = 1 - Math.exp(-(q.cp < 0.05 ? 60 : 13) * dt);
      if (c.power > 0) { q.cx += (c.x - q.cx) * glide; q.cy += (c.y - q.cy) * glide; q.cr += (c.r - q.cr) * glide; }
      q.cp += (c.power - q.cp) * (1 - Math.exp(-7 * dt));
      el.parentElement?.style.setProperty('--hx', q.hx.toFixed(3));
      el.parentElement?.style.setProperty('--hy', q.hy.toFixed(3));
      stage.current.draw({
        w: el.clientWidth, h: el.clientHeight, d: Math.min(1.5, window.devicePixelRatio || 1), now: (ms - q.born) / 1000 + 20, t,
        from: joined ? 2 : q.from, to: joined ? 3 : PLACE[q.act], solid: q.solid, sweep: -0.1 + (t - 2.1) * 0.75, hx: q.hx, hy: q.hy, gold: gold ? 1 : 0, call: [q.cx, q.cy, q.cr, q.cp], burst: Math.min(9, (ms - c.burst) / 1000),
      });
    },
    // The sky at the end hardly moves.
    { fps: () => (s.current.act === 'cast' && call.current.power === 0 && s.current.cp < 0.02 && performance.now() - s.current.begin > 3500 ? 30 : 60), enabled: !simple }
  );
  return simple ? <CreditsDots act={act} gold={gold} /> : <canvas ref={canvas} className="cr-sky" aria-hidden="true" />;
};
