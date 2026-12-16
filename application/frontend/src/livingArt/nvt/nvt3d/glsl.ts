/**
 * NVT-3D shared GLSL chunks (r41) — compact, WebGL1-compatible GLSL used by
 * the procedural scene shaders. No device-specific extensions; every chunk
 * compiles on WebGL2 (and WebGL1 fallback of the same feature level).
 */

/** Hash + 3D value noise + fbm — the procedural texture basis for all bodies.
 *  Compile-time detail scale: nvtFbm's max octave count is 4 * scale, so low
 *  tiers compile cheaper fragment shaders (§27 adaptive detail). */
export function glslNoise(detailScale: number): string {
  const maxOct = Math.max(1, Math.min(4, Math.round(4 * detailScale)));
  return /* glsl */ `
  float nvtHash(vec3 p) {
    p = fract(p * 0.3183099 + vec3(0.1, 0.2, 0.3));
    p *= 17.0;
    return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
  }
  float nvtNoise(vec3 x) {
    vec3 i = floor(x);
    vec3 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(mix(nvtHash(i + vec3(0,0,0)), nvtHash(i + vec3(1,0,0)), f.x),
          mix(nvtHash(i + vec3(0,1,0)), nvtHash(i + vec3(1,1,0)), f.x), f.y),
      mix(mix(nvtHash(i + vec3(0,0,1)), nvtHash(i + vec3(1,0,1)), f.x),
          mix(nvtHash(i + vec3(0,1,1)), nvtHash(i + vec3(1,1,1)), f.x), f.y),
      f.z);
  }
  float nvtFbm(vec3 p, float oct) {
    float sum = 0.0;
    float amp = 0.55;
    for (float i = 0.0; i < ${maxOct.toFixed(1)}; i++) {
      if (i >= oct) break;
      sum += nvtNoise(p) * amp;
      p *= 2.07;
      amp *= 0.5;
    }
    return sum;
  }
`;
}

/** Standard vertex payload for sphere-body shaders. */
export const GLSL_BODY_VERT = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vWorldPos;
  void main() {
    vNormal = normalize(normalMatrix * normal);
    vPos = position;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xyz;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

/**
 * Sphere-body fragment header — view/light direction derivations shared by
 * sun, moon and planet shading.
 */
export const GLSL_BODY_FRAG_HEAD = /* glsl */ `
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vWorldPos;
  uniform vec3 uLightDir;
  uniform vec3 uCamPos;
  uniform float uTime;
`;

/** Soft round point sprite for Points-based particles. */
export const GLSL_POINT_FRAG_HEAD = /* glsl */ `
  varying float vTwinkle;
  float disc(vec2 uv) {
    float d = length(uv - 0.5) * 2.0;
    return smoothstep(1.0, 0.15, d);
  }
`;

/** Full-detail chunk (default) — retained for direct imports. */
export const GLSL_NOISE = glslNoise(1.0);
