/**
 * The worlds behind a link, in three dimensions. Everything is one shape, a box
 * with round edges that can be a card, a bar, a tile or a ball, drawn many times in
 * one go by the graphics chip. A world only says where each piece is at a moment.
 * No picture is loaded, and nothing here says anything about the link.
 */
import type { SupportedPlatformLogoId } from '../../utils/platformDetect';

export type WorldId = SupportedPlatformLogoId | 'site';
/** The signs on a face. */
const G = { none: 0, play: 1, heart: 2, person: 3, post: 4, picture: 5, note: 6, page: 7 } as const;

const FLOATS = 16;
const MAX = 220;

const VS = /* glsl */ `#version 300 es
precision highp float;
layout(location=0) in vec3 n; layout(location=1) in vec3 s;
layout(location=2) in vec4 place; // middle, size 0..1
layout(location=3) in vec4 turn;  // three angles, sign
layout(location=4) in vec4 box;   // half width, height, depth, roundness
layout(location=5) in vec4 tone;  // colour, strength
uniform vec4 view; // width/height, how far the middle is above the centre, camera x, y
out vec3 N; out vec3 W; out vec3 tint; out vec3 spot; flat out float sign_; flat out float power; flat out vec2 half_;
void main() {
  float radius = min(box.w, min(box.x, min(box.y, box.z)));
  vec3 p = s * (box.xyz - radius) + n * radius;
  spot = p; half_ = box.xy;
  vec3 c = cos(turn.xyz), d = sin(turn.xyz);
  mat3 Z = mat3(c.z, d.z, 0, -d.z, c.z, 0, 0, 0, 1), X = mat3(1, 0, 0, 0, c.x, d.x, 0, -d.x, c.x), Y = mat3(c.y, 0, -d.y, 0, 1, 0, d.y, 0, c.y);
  mat3 M = Y * X * Z; N = M * n; W = M * (p * place.w) + place.xyz;
  vec3 e = W - vec3(view.zw, 6.0); float z = max(0.35, -e.z);
  gl_Position = vec4(e.x * 2.15 / view.x, e.y * 2.15 + view.y * z, 0.0, z);
  tint = tone.rgb; sign_ = turn.w; power = tone.a * smoothstep(0.35, 1.4, -e.z) * smoothstep(26.0, 13.0, -e.z);
}`;

const FS = /* glsl */ `#version 300 es
precision highp float;
in vec3 N; in vec3 W; in vec3 tint; in vec3 spot; flat in float sign_; flat in float power; flat in vec2 half_;
uniform vec4 view; uniform vec4 screen; uniform float light; uniform vec3 glow; uniform float vivid; out vec4 o;
float seg(vec2 p, vec2 a, vec2 b) { vec2 q = p - a, d = b - a; return length(q - d * clamp(dot(q, d) / dot(d, d), 0.0, 1.0)); }
float rect(vec2 p, vec2 b, float r) { vec2 q = abs(p) - b + r; return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r; }
float sign2(vec2 p) {
  if (sign_ < 1.5) { p.x += 0.06; vec2 q = vec2(p.x, abs(p.y)); return max(-p.x - 0.2, dot(q, normalize(vec2(0.62, 1.0))) - 0.235) - 0.03; }
  if (sign_ < 2.5) { p.y += 0.28; p.x = abs(p.x); p *= 1.45; float d = p.y + p.x > 1.0 ? length(p - vec2(0.25, 0.75)) - 0.35355 : min(length(p - vec2(0.0, 1.0)), length(p - 0.5 * max(p.x + p.y, 0.0))) * sign(p.x - p.y); return d / 1.45; }
  if (sign_ < 3.5) return min(length(p - vec2(0.0, 0.24)) - 0.2, max(length(p - vec2(0.0, -0.52)) - 0.46, -p.y - 0.52));
  if (sign_ < 4.5) return min(length(p - vec2(-half_.x / half_.y + 0.36, 0.42)) - 0.17, min(min(rect(p - vec2(0.2, 0.46), vec2(0.5, 0.055), 0.05), rect(p - vec2(-0.08, -0.02), vec2(half_.x / half_.y - 0.34, 0.055), 0.05)), rect(p - vec2(-0.3, -0.36), vec2(half_.x / half_.y - 0.6, 0.055), 0.05)));
  if (sign_ < 5.5) return min(length(p - vec2(0.3, 0.28)) - 0.13, max(min(dot(vec2(abs(p.x + 0.22), p.y + 0.06), normalize(vec2(1.0, 0.9))) - 0.08, dot(vec2(abs(p.x - 0.28), p.y + 0.2), normalize(vec2(1.0, 0.9))) - 0.08), -p.y - 0.46));
  if (sign_ < 6.5) return min(min(length((p - vec2(-0.2, -0.32)) * vec2(1.0, 1.25)) - 0.17, seg(p, vec2(-0.06, -0.3), vec2(-0.06, 0.42)) - 0.045), seg(p, vec2(-0.06, 0.42), vec2(0.3, 0.26)) - 0.075);
  return min(min(rect(p - vec2(0.0, 0.3), vec2(0.44, 0.06), 0.05), rect(p, vec2(0.44, 0.06), 0.05)), rect(p - vec2(-0.12, -0.3), vec2(0.32, 0.06), 0.05));
}
void main() {
  vec3 n = normalize(N), v = normalize(vec3(view.zw, 6.0) - W), r = reflect(-v, n); float nv = max(dot(n, v), 0.0);
  float key = max(dot(n, normalize(vec3(-0.35, 0.85, 0.55))), 0.0);
  // A soft box above, a floor that gives a little of the colour back, an edge that shines.
  float box = smoothstep(0.55, 0.95, r.y) * 0.75 + smoothstep(0.2, 0.28, r.y) * smoothstep(0.5, 0.42, r.y) * 0.22;
  vec3 c = tint * (0.34 + 0.2 * light + 0.78 * key) + box * mix(vec3(0.8, 0.88, 1.0), vec3(1.0), light) * 0.62;
  c += glow * (pow(1.0 - nv, mix(3.0, 2.6, vivid)) * mix(0.85, 1.1, vivid) + max(-n.y, 0.0) * 0.16) * (1.0 - light * 0.55);
  // The lively worlds: colour that glows from inside, and more of it.
  c += tint * 0.16 * vivid * (1.0 - light * 0.5);
  c = mix(vec3(dot(c, vec3(0.299, 0.587, 0.114))), c, 1.0 + 0.18 * vivid);
  if (sign_ > 0.5 && spot.z > 0.0) {
    vec2 p = spot.xy / half_.y; float d = sign2(p), w = fwidth(d) + 0.004; float in_ = smoothstep(w, -w, d) * smoothstep(0.2, 0.6, abs(nv) + 0.25);
    c = mix(c, vec3(1.0) * (0.86 + 0.14 * key), in_ * 0.94);
    if (sign_ < 1.5) { // the line of a player
      float y = p.y + 0.82, wide = half_.x / half_.y - 0.16, f = sign_ - 1.0; // 1.02 to 1.48: how much has played
      float at = f > 0.01 ? clamp((f - 0.02) / 0.46, 0.0, 1.0) : fract(sin(tint.r * 91.0 + half_.x * 7.0) * 43.0) * 0.6 + 0.2; float bar = smoothstep(0.05, 0.03, abs(y)) * step(abs(p.x), wide);
      c = mix(c, p.x < -wide + 2.0 * wide * at ? glow : vec3(0.75), bar * 0.95);
    }
  }
  // Quiet where the words are, and towards the field below.
  vec2 q = vec2(gl_FragCoord.x, screen.y - gl_FragCoord.y) / screen.xy; vec2 m = (q - vec2(0.5, 0.49)) / vec2(0.235, 0.31);
  float a = power * mix(0.07, 1.0, smoothstep(0.62, 1.3, length(m))) * smoothstep(0.86, 0.6, q.y) * mix(0.3, 1.0, smoothstep(0.1, 0.3, q.y));
  o = vec4(clamp(c, 0.0, 1.0), 1.0) * clamp(a, 0.0, 1.0);
}`;

/** A cube of which every side is a grid that bends round at its edges. */
function mesh(): { data: Float32Array; index: Uint16Array } {
  const line = [[-1, -1], [-0.6, -1], [-0.28, -1], [0, -1], [0, 1], [0.28, 1], [0.6, 1], [1, 1]];
  const data: number[] = [];
  const index: number[] = [];
  for (let axis = 0; axis < 3; axis += 1) for (const side of [-1, 1]) {
    const start = data.length / 6;
    for (const [v, vs] of line) for (const [u, us] of line) {
      const n = [0, 0, 0];
      const s = [0, 0, 0];
      n[axis] = side; s[axis] = side;
      n[(axis + 1) % 3] = u; s[(axis + 1) % 3] = us;
      n[(axis + 2) % 3] = v; s[(axis + 2) % 3] = vs;
      const l = Math.hypot(n[0], n[1], n[2]);
      data.push(n[0] / l, n[1] / l, n[2] / l, s[0], s[1], s[2]);
    }
    for (let y = 0; y < 7; y += 1) for (let x = 0; x < 7; x += 1) {
      const a = start + y * 8 + x;
      const q = [a, a + 1, a + 8, a + 1, a + 9, a + 8];
      index.push(...(side > 0 ? q : [q[0], q[2], q[1], q[3], q[5], q[4]]));
    }
  }
  return { data: new Float32Array(data), index: new Uint16Array(index) };
}

const TAU = Math.PI * 2;
const at = (n: number) => { const s = Math.sin(n * 127.1 + 11.7) * 43758.5453; return s - Math.floor(s); };
const mod = (a: number, b: number) => ((a % b) + b) % b;
/** Goes past and comes back, like something thrown into its place. */
const spring = (x: number) => (x <= 0 ? 0 : x > 3 ? 1 : 1 - Math.exp(-4.6 * x) * Math.cos(5.2 * x));
const travel = (t: number, push: number, calm: number, busy: number) => push * (1 - Math.exp(-2.1 * t)) + calm * t + busy;
type Rgb = [number, number, number];
const hex = (h: string): Rgb => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];

/** Puts one piece: middle, angles, half sizes, roundness (never more than the smallest half
 * size, or the piece becomes a small ball), colour, sign, how late it comes. */
type Put = (x: number, y: number, z: number, rx: number, ry: number, rz: number, w: number, h: number, d: number, r: number, c: Rgb, sign?: number, late?: number, alpha?: number) => void;
type World = (put: Put, t: number, busy: number, light: boolean, wide: number, aspect: number) => void;

const WARM = ['#fdc468', '#fa7e1e', '#e8386c', '#c22f9a', '#8a3ac8', '#5b52d8'].map(hex);
const TT = ['#fe2c55', '#25f4ee', '#0b0d14', '#c8215a'].map(hex);
/** The screens of TikTok: bright, as videos are. */
const TT_SCREEN = ['#f0386e', '#2bcde6', '#e9579c', '#7a64ee', '#22d3b4', '#ef7a3c'].map(hex);
/** The reds of YouTube, from the logo to a warm light: no brick or dark wine. */
const YT = ['#f2263a', '#e8332f', '#f0564b', '#e02a55', '#ee6440'].map(hex);
const YT_WHITE = hex('#fff4f4');
const BLUE = ['#1877f2', '#3f8cff', '#0f5fd0', '#6aa8ff'].map(hex);
const SITE = ['#3a6df0', '#19a7c9', '#7b5cf0', '#2f8f6b', '#e08a2c', '#d8527c'].map(hex);

const WORLDS: Record<WorldId, World> = {
  // Four videos, two on each side of the words, never in each other's way, all on one
  // beat (120 a minute, faster while a link is read). Each one plays: its red line fills;
  // at the end it turns round once on a spring and comes back as the next video. Under the
  // near ones an equalizer jumps to the beat, play buttons go round them, and each screen
  // has a red light behind it.
  youtube(put, t, busy, light, _wide, aspect) {
    const roomy = aspect >= 2.6;
    const k = Math.min(1, Math.max(0.62, aspect / 3.4)); // smaller videos in a small stage
    const SLOTS = roomy
      ? [[-0.4, 0.12, -1.4, 0.4], [0.4, 0.12, -1.4, -0.4], [-0.8, 0.32, -4.2, 0.62], [0.8, 0.32, -4.2, -0.62]]
      : [[-0.66, 0.36, -1.6, 0.45], [0.66, 0.36, -1.6, -0.45]];
    const tempo = 2 + busy * 0.8;
    const beat = (1 - mod(t * tempo, 1)) ** 3; // a kick on every beat that fades
    const glowTone = light ? YT[1] : YT[0];
    for (let i = 0; i < SLOTS.length; i += 1) {
      const [share, y, z, face] = SLOTS[i];
      const x = (share * aspect * (6 - z)) / 2.15;
      const near = i < 2;
      const pace = 0.13 + 0.025 * at(i + 3);
      const run = t * pace + 0.15 + 0.6 * at(i) + busy * 0.5;
      const lap = Math.floor(run);
      const since = (run - lap) / pace; // seconds since this video started
      const turn = lap > 0 ? TAU * spring(since * 1.25) : 0;
      const hop = lap > 0 ? Math.exp(-3.2 * since) * Math.sin(Math.min(Math.PI, since * 4.2)) : 0;
      const shown = lap - (lap > 0 && since < 0.32 ? 1 : 0); // the new video appears while its back is turned
      const pump = 1 + beat * (near ? 0.035 : 0.02);
      const yy = y + Math.sin(t * 0.55 + i * 2.1) * 0.06 + hop * 0.3;
      const ry = face + Math.sin(t * 0.33 + i * 1.3) * 0.06 + (x < 0 ? turn : -turn);
      const w = 1.2 * k * pump, h = 0.675 * k * pump;
      // The light of the screen, behind it.
      put(x, yy, z - 0.12, 0, ry, 0, w * 1.1, h * 1.14, 0.01, 0.01, glowTone, 0, 0.14 + 0.1 * i, 0.2 + beat * 0.16);
      put(x, yy, z + hop * 0.5, -0.05 + Math.sin(t * 0.4 + i) * 0.03, ry, 0, w, h, 0.06, 0.09 * k, YT[mod(i * 2 + shown, YT.length)], G.play + 0.02 + 0.46 * (run - lap), 0.14 + 0.1 * i);
      if (!near) continue;
      // The equalizer under the video: bars that jump on the beat, red to white.
      for (let j = 0; j < 14; j += 1) {
        const level = 0.25 + 0.75 * Math.abs(Math.sin(t * (3.1 + at(j + i * 20) * 2.6) + j * 0.9)) * (0.55 + 0.45 * beat);
        const bh = 0.05 + level * 0.2 * k;
        put(x + (j - 6.5) * 0.085 * k, yy - h - 0.62 * k + bh, z + 0.05, 0, ry * 0.6, 0, 0.028 * k, bh, 0.02, 0.02, j % 4 === 0 ? YT_WHITE : YT[j % 3], 0, 0.5 + 0.02 * j);
      }
      // Three play buttons that go round the video.
      for (let q = 0; q < 3; q += 1) {
        const a = t * (0.7 + 0.15 * q) * (x < 0 ? 1 : -1) + (q * TAU) / 3 + i;
        const s2 = (0.12 + 0.03 * q) * k * (1 + beat * 0.15);
        put(x + Math.cos(a) * w * 1.25, yy + Math.sin(a) * h * 1.35, z + Math.sin(a) * 0.6, 0, 0, 0, s2 * 1.4, s2, 0.05, 0.05, q === 1 ? YT_WHITE : YT[0], G.play + 0.01, 0.7 + 0.12 * q);
      }
    }
    // Small red play buttons that rise from below now and then, like a live chat.
    for (let i = 0; i < 8; i += 1) {
      const u = mod(t * 0.22 + busy * 0.4 + at(i + 60), 1);
      const side = i % 2 ? 1 : -1;
      const x = side * (0.25 + 0.5 * at(i + 70)) * aspect * 2.6;
      const s2 = (0.09 + 0.05 * at(i + 80)) * k;
      put(x, -1.9 + u * 3.6, -2.4, 0, 0, Math.sin(u * 6 + i) * 0.25, s2 * 1.4, s2, 0.04, 0.04, YT[i % 3], G.play + 0.01, 1 + 0.06 * i, Math.sin(u * Math.PI));
    }
  },
  // Four tall videos, like phones held up, two on each side of the words, on one beat.
  // Each phone has the cyan and red copies of the logo just behind it, that open wider on
  // every beat; now and then one is swiped: it turns over upwards on a spring and comes back
  // as the next video. A record turns by the near ones, hearts stream up, and far at the
  // edges the feed keeps scrolling. Reading a link makes everything go faster.
  tiktok(put, t, busy, _light, _wide, aspect) {
    const roomy = aspect >= 2.6;
    const k = Math.min(1, Math.max(0.62, aspect / 3.4));
    const SLOTS = roomy
      ? [[-0.36, 0.06, -1.4, 0.32], [0.36, 0.06, -1.4, -0.32], [-0.74, 0.22, -4.0, 0.5], [0.74, 0.22, -4.0, -0.5]]
      : [[-0.62, 0.26, -1.6, 0.4], [0.62, 0.26, -1.6, -0.4]];
    const tempo = 2.1 + busy * 0.9;
    const beat = (1 - mod(t * tempo, 1)) ** 3;
    for (let i = 0; i < SLOTS.length; i += 1) {
      const [share, y, z, face] = SLOTS[i];
      const x = (share * aspect * (6 - z)) / 2.15;
      const near = i < 2;
      const pace = 0.15 + 0.02 * at(i + 5);
      const run = t * pace + 0.2 + 0.55 * at(i + 11) + busy * 0.6;
      const lap = Math.floor(run);
      const since = (run - lap) / pace; // seconds since the last swipe
      const swipe = lap > 0 ? TAU * spring(since * 1.1) : 0;
      const shown = lap - (lap > 0 && since < 0.36 ? 1 : 0); // the next video appears while it faces away
      const pump = 1 + beat * (near ? 0.04 : 0.02);
      const yy = y + Math.sin(t * 0.5 + i * 1.9) * 0.05 + beat * 0.03;
      const rx = -0.04 + swipe;
      const ry = face + Math.sin(t * 0.3 + i * 1.1) * 0.05;
      const rz = Math.sin(t * 0.42 + i) * 0.02;
      const w = 0.54 * k * pump, h = 0.96 * k * pump;
      // The split of the logo: cyan up and left, red down and right, wider on the beat.
      const split = (0.06 + beat * 0.06) * k;
      put(x - split, yy + split * 0.6, z - 0.1, rx, ry, rz, w, h, 0.03, 0.12 * k, TT[1], 0, 0.14 + 0.1 * i, 0.9);
      put(x + split, yy - split * 0.6, z - 0.06, rx, ry, rz, w, h, 0.03, 0.12 * k, TT[0], 0, 0.14 + 0.1 * i, 0.9);
      put(x, yy, z, rx, ry, rz, w, h, 0.06, 0.12 * k, TT_SCREEN[mod(i + shown, TT_SCREEN.length)], mod(i + shown, 2) ? G.heart : G.note, 0.14 + 0.1 * i);
      if (!near) continue;
      // A record that turns by the phone, with a cyan and red edge.
      const disc = 0.2 * k * (1 + beat * 0.08);
      const dx = x + (share < 0 ? -1 : 1) * w * 0.72; // on the outer bottom corner, as in the app
      put(dx, yy - h * 0.8, z + 0.5, 0, 0, t * 2.4 * (share < 0 ? -1 : 1), disc * 1.08, disc * 1.08, 0.05, 0.05, i ? TT[0] : TT[1], 0, 0.6);
      put(dx, yy - h * 0.8, z + 0.53, 0, 0, t * 2.4 * (share < 0 ? -1 : 1), disc, disc, 0.07, 0.07, TT[2], G.note, 0.62);
    }
    // Far at both edges, the feed: two columns of tall videos that keep scrolling up.
    const scroll = travel(t, 1.6, 0.18, busy * 0.9);
    for (let side = -1; side <= 1; side += 2) for (let j = 0; j < 6; j += 1) {
      const y = mod(j * 1.62 + scroll * (side > 0 ? 1 : 0.85), 9.72) - 4.86; // one card after the other, never on top
      const x = (side * 0.9 * aspect * (6 + 5.2)) / 2.15; // near the edge of the stage, outside the phones
      const fade = Math.sin(((y + 4.86) / 9.72) * Math.PI);
      put(x, y, -5.2, 0, side * -0.45, 0, 0.42, 0.74, 0.03, 0.08, TT_SCREEN[mod(j + (side > 0 ? 1 : 0), TT_SCREEN.length)], j % 2 ? G.note : G.play, 0.35 + 0.04 * j, fade);
    }
    // Streams of hearts from the near phones, red, cyan and white, bigger on the beat.
    for (let i = 0; i < 16; i += 1) {
      const from = i % 2; // the two near phones, there in every size
      const [share, , z] = SLOTS[from];
      const x0 = (share * aspect * (6 - z)) / 2.15;
      const u = mod(t * (0.3 + 0.08 * at(i + 3)) + busy * 0.5 + at(i + 40), 1);
      const s2 = (0.16 + 0.07 * at(i + 9)) * k * (1 + beat * 0.2);
      const col = i % 3 === 0 ? TT_SCREEN[2] : i % 3 === 1 ? TT[0] : TT[1];
      put(x0 + Math.sin(u * 7 + i) * 0.22 + (share < 0 ? -0.2 : 0.2) * k, -0.7 + u * 3.4, z + 0.45, 0, 0, Math.sin(u * 5 + i) * 0.35, s2, s2, 0.04, 0.04, col, G.heart, 0.9 + 0.05 * i, Math.sin(u * Math.PI));
    }
  },
  // Pictures, films and hearts on three tilted rings.
  instagram(put, t, busy, _light, wide) {
    const turn = travel(t, 2.4, 0.17, busy * 1.3);
    for (let i = 0; i < 42; i += 1) {
      const ring = i % 3;
      const k = Math.floor(i / 3);
      const a = (k / 14) * TAU + turn * (ring === 1 ? -0.8 : 1 - ring * 0.12) + ring * 0.7;
      const rr = 3.55 + ring * 0.78;
      const y = Math.sin(a) * rr * [0.2, -0.3, 0.12][ring] + [0.75, -0.15, -0.95][ring];
      const beat = 1 + 0.12 * Math.max(0, Math.sin(t * 2.2 + i * 1.7)) ** 8;
      const size = (0.36 + at(i) * 0.18) * beat;
      put(Math.cos(a) * rr * wide, y, Math.sin(a) * rr * 0.85 - 1.3, Math.sin(t * 0.8 + i) * 0.14, Math.cos(a) * 0.65 + Math.sin(t * 0.5 + i) * 0.12, Math.sin(t * 0.6 + i * 2) * 0.1, size, size, 0.075, 0.075, WARM[(k + ring * 2) % 6], [G.heart, G.picture, G.play, G.heart, G.person][(k + ring) % 5], 0.022 * k);
    }
  },
  // People who find each other.
  facebook(put, t, busy, _light, wide) {
    const n = 30;
    const p: [number, number, number][] = [];
    for (let i = 0; i < n; i += 1) {
      const a = i * 2.39996 + t * 0.07 + busy * 0.25;
      const r = 2.5 + 3.1 * Math.sqrt((i + 0.6) / n);
      p.push([Math.cos(a) * r * 1.04 * wide, Math.sin(a) * r * 0.44 + Math.sin(t * 0.9 + i * 1.9) * 0.1 + 0.1, Math.sin(a * 1.7 + i) * 1.5 - 1.1]);
    }
    for (let i = 0; i < n; i += 1) for (const j of [i + 5, i + 8]) {
      if (j >= n) continue;
      const grow = Math.min(1, Math.max(0, (t - 0.45 - i * 0.03) / 0.55));
      if (grow <= 0) continue;
      const [a, b] = [p[i], p[j]];
      const d = [(b[0] - a[0]) * grow, (b[1] - a[1]) * grow, (b[2] - a[2]) * grow];
      const l = Math.hypot(d[0], d[1], d[2]);
      put(a[0] + d[0] / 2, a[1] + d[1] / 2, a[2] + d[2] / 2, 0, Math.atan2(-d[2], d[0]), Math.asin(d[1] / l), l / 2, 0.014, 0.014, 0.014, [0.45, 0.67, 1], G.none, -1, 0.5);
      if ((i + j) % 3 === 0) { const q = mod(t * 0.55 + busy * 1.5 + at(i + j), 1); put(a[0] + d[0] * q, a[1] + d[1] * q, a[2] + d[2] * q, 0, 0, 0, 0.055, 0.055, 0.055, 0.055, [0.9, 0.96, 1], G.none, -1, Math.sin(q * Math.PI)); }
    }
    p.forEach(([x, y, z], i) => { const big = i % 3 === 1; const s = big ? 0.42 : 0.2 + at(i) * 0.1; put(x, y, z, 0, Math.sin(t * 0.7 + i) * 0.35, 0, s, s, s * 0.5, s * 0.5, BLUE[i % 4], big ? G.person : i % 5 === 0 ? G.heart : G.none, 0.02 * i); });
  },
  // Posts at the speed of light.
  x(put, t, busy, light, wide) {
    const way = travel(t, 22, 2.3, busy * 15);
    const fast = 1 + 14 * Math.exp(-1.7 * t) + (busy > 0 ? 1.2 : 0);
    const ink: Rgb = light ? [0.1, 0.12, 0.17] : [0.92, 0.95, 1];
    for (let i = 0; i < 100; i += 1) {
      const a = at(i) * TAU;
      const r = 1.9 + at(i + 300) * 4.6;
      const z = mod(at(i + 600) * 24 + way * (0.8 + at(i + 50) * 0.5), 24) - 18;
      put(Math.cos(a) * r * 1.25 * wide, Math.sin(a) * r * 0.66, z, 0, 0, 0, 0.011, 0.011, 0.16 * fast, 0.011, ink, G.none, -1, 0.75);
    }
    for (let i = 0; i < 26; i += 1) {
      // Left, right and above, never through the words in the middle.
      const a = i * 2.39996;
      const z = mod(i * 0.74 + way * 0.42, 19.2) - 14;
      put(Math.cos(a) * 3.3 * wide, Math.sin(a) * 1.9, z, Math.sin(a) * 0.3, -Math.cos(a) * 0.7, Math.sin(t * 0.5 + i) * 0.07, 0.86, 0.5, 0.045, 0.045, light ? [0.2, 0.23, 0.3] : [0.2, 0.23, 0.31], i % 4 === 3 ? G.play : G.post, 0.03 * (i % 8));
    }
  },
  // A globe made of what sites are made of.
  site(put, t, busy, _light, wide) {
    const turn = travel(t, 2.6, 0.22, busy * 1.6);
    const n = 96;
    for (let i = 0; i < n; i += 1) {
      const y = 1 - (2 * (i + 0.5)) / n;
      const q = Math.sqrt(1 - y * y);
      const a = i * 2.39996 + turn;
      const rr = 3.35 + Math.sin(t * 1.3 + i) * 0.05;
      const tip = 0.16;
      const X = Math.sin(a) * q * rr * 1.2;
      const Y = y * rr * 0.62;
      put(X * Math.min(1.35, wide), Y - X * tip * 0.35, Math.cos(a) * q * rr - 2.1, -Math.asin(y) * 0.8, a, 0, 0.3, 0.2, 0.035, 0.035, SITE[i % 6], [G.picture, G.page, G.play, G.note, G.page][i % 5], 0.006 * i);
    }
    for (let i = 0; i < 16; i += 1) { const u = mod(t * 0.28 + busy * 0.8 + i / 16, 1); const a = i * 1.7 + turn * 0.4; const r = 1 + u * 5; put(Math.cos(a) * r, Math.sin(a) * r * 0.5, 0.6 - u * 2, 0, 0, 0, 0.045, 0.045, 0.045, 0.045, [0.75, 0.88, 1], G.none, -1, Math.sin(u * Math.PI)); }
  },
};

const GLOW: Record<WorldId, Rgb> = { youtube: [0.95, 0.16, 0.2], tiktok: [0.3, 0.82, 0.95], instagram: [0.95, 0.35, 0.8], facebook: [0.3, 0.6, 1], x: [0.75, 0.85, 1], site: [0.35, 0.65, 1] };

export interface Stage3d {
  draw(v: { id: WorldId; w: number; h: number; dpr: number; t: number; busy: number; light: boolean; hand: { x: number; y: number; on: number } }): void;
  end(): void;
}

export function open3d(canvas: HTMLCanvasElement): Stage3d | null {
  const g = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: true, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!g) return null;
  const p = g.createProgram()!;
  for (const [kind, text] of [[g.VERTEX_SHADER, VS], [g.FRAGMENT_SHADER, FS]] as const) {
    const s = g.createShader(kind)!;
    g.shaderSource(s, text);
    g.compileShader(s);
    if (!g.getShaderParameter(s, g.COMPILE_STATUS)) { console.warn('media stage', g.getShaderInfoLog(s)); return null; }
    g.attachShader(p, s);
  }
  g.linkProgram(p);
  if (!g.getProgramParameter(p, g.LINK_STATUS)) { console.warn('media stage', g.getProgramInfoLog(p)); return null; }
  const u = Object.fromEntries(['view', 'screen', 'light', 'glow', 'vivid'].map((n) => [n, g.getUniformLocation(p, n)]));
  const m = mesh();
  const vao = g.createVertexArray();
  g.bindVertexArray(vao);
  g.bindBuffer(g.ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ARRAY_BUFFER, m.data, g.STATIC_DRAW);
  for (const [i, off] of [[0, 0], [1, 12]]) { g.enableVertexAttribArray(i); g.vertexAttribPointer(i, 3, g.FLOAT, false, 24, off); }
  g.bindBuffer(g.ELEMENT_ARRAY_BUFFER, g.createBuffer());
  g.bufferData(g.ELEMENT_ARRAY_BUFFER, m.index, g.STATIC_DRAW);
  const inst = g.createBuffer();
  g.bindBuffer(g.ARRAY_BUFFER, inst);
  g.bufferData(g.ARRAY_BUFFER, MAX * FLOATS * 4, g.DYNAMIC_DRAW);
  for (let i = 0; i < 4; i += 1) { g.enableVertexAttribArray(2 + i); g.vertexAttribPointer(2 + i, 4, g.FLOAT, false, FLOATS * 4, i * 16); g.vertexAttribDivisor(2 + i, 1); }
  g.enable(g.CULL_FACE);
  g.enable(g.BLEND);
  g.blendFunc(g.ONE, g.ONE_MINUS_SRC_ALPHA);

  const raw = new Float32Array(MAX * FLOATS);
  const sorted = new Float32Array(MAX * FLOATS);
  // How far the hand has pushed each piece: it gives way and swings back.
  const push = new Float32Array(MAX);
  const speed = new Float32Array(MAX);
  const order: number[] = [];
  let before = 0;
  let world: WorldId | null = null;
  return {
    draw({ id, w, h, dpr, t, busy, light, hand }) {
      const W = Math.round(w * dpr);
      const H = Math.round(h * dpr);
      if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
      if (world !== id) { world = id; push.fill(0); speed.fill(0); }
      const dt = Math.min(0.033, Math.max(0.001, t - before));
      before = t;
      const aspect = w / h;
      const rise = 0.38;
      const cam = [hand.x * 0.55, -hand.y * 0.3];
      let n = 0;
      const put: Put = (x, y, z, rx, ry, rz, hw, hh, hd, r, c, sign = 0, late = 0, alpha = 1) => {
        if (n >= MAX) return;
        // Every piece is thrown out of the logo into its place.
        const e = late < 0 ? Math.min(1, Math.max(0, t * 2)) : spring((t - late) * 1.15);
        const size = late < 0 ? 1 : Math.min(1.15, Math.max(0, e));
        let X = late < 0 ? x : x * e;
        let Y = late < 0 ? y : y * e;
        let Z = late < 0 ? z : 1.2 + (z - 1.2) * e;
        const i = n;
        if (hand.on > 0.01 && late >= 0) {
          const far = Math.max(0.4, 6 - Z);
          const sx = ((X - cam[0]) * 2.15) / aspect / far;
          const sy = ((Y - cam[1]) * 2.15) / far + rise;
          const d = Math.hypot((sx - hand.x) * aspect, sy + hand.y);
          const want = hand.on * Math.max(0, 1 - d / 0.62) ** 2;
          speed[i] += ((want - push[i]) * 130 - speed[i] * 13) * dt;
        } else speed[i] += (-push[i] * 130 - speed[i] * 13) * dt;
        push[i] += speed[i] * dt;
        const f = push[i];
        X += (X - cam[0]) * f * 0.1; Y += f * 0.16; Z += f * 1.5;
        const o = n * FLOATS;
        raw.set([X, Y, Z, size * (1 + f * 0.12), rx - f * 0.25, ry * (1 - f * 0.6) + (late < 0 ? 0 : (1 - e) * 2.4), rz, sign, hw, hh, hd, r, c[0], c[1], c[2], late < 0 ? alpha * e : alpha * Math.min(1, Math.max(0, (t - late) * 5))], o);
        n += 1;
      };
      WORLDS[id](put, t, busy, light, Math.min(1.75, Math.max(1, aspect / 1.7)), aspect);
      order.length = n;
      for (let i = 0; i < n; i += 1) order[i] = i;
      order.sort((a, b) => raw[a * FLOATS + 2] - raw[b * FLOATS + 2]);
      for (let i = 0; i < n; i += 1) sorted.set(raw.subarray(order[i] * FLOATS, order[i] * FLOATS + FLOATS), i * FLOATS);
      g.viewport(0, 0, W, H);
      g.clearColor(0, 0, 0, 0);
      g.clear(g.COLOR_BUFFER_BIT);
      g.useProgram(p);
      g.bindVertexArray(vao);
      g.bindBuffer(g.ARRAY_BUFFER, inst);
      g.bufferSubData(g.ARRAY_BUFFER, 0, sorted, 0, n * FLOATS);
      g.uniform4f(u.view, aspect, rise, cam[0], cam[1]);
      g.uniform4f(u.screen, W, H, 0, 0);
      g.uniform1f(u.light, light ? 1 : 0);
      g.uniform3f(u.glow, ...GLOW[id]);
      g.uniform1f(u.vivid, id === 'youtube' || id === 'tiktok' ? 1 : 0);
      g.drawElementsInstanced(g.TRIANGLES, m.index.length, g.UNSIGNED_SHORT, 0, n);
    },
    end() { g.getExtension('WEBGL_lose_context')?.loseContext(); },
  };
}
