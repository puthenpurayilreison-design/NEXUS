import{TAU as e,follow as t}from"./kit-WyJJ5-v8.js";var n=`
precision highp float;
varying vec2 vUv;
uniform vec3 uEye; uniform mat3 uCam; uniform float uAspect, uTan, uTime;
uniform vec4 uStar; // angle, radius, heat, stretch
const float IN = 2.7, OUT = 10.5;
// Never pow(x, 2.0): for x below zero a real graphics card answers "not a number", and the whole disc was gone.
float sq(float x) { return x * x; }
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
uniform sampler2D uNoise; // one random number for each whole point: the card mixes four of them at once
float n2(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3.0 - 2.0 * f); return texture2D(uNoise, (i + f + 0.5) / 256.0).r; }
float fb(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 4; i++) { s += a * n2(p); p = p * 2.07 + 3.7; a *= 0.5; } return s; }
float fb3(vec2 p) { return 0.5 * n2(p) + 0.25 * n2(p * 2.07 + 3.7) + 0.156 * n2(p * 4.285 + 11.36); }
vec3 heat(float t) { // from ember to white-blue
  return vec3(smoothstep(0.0, 0.55, t), pow(smoothstep(0.12, 1.0, t), 1.25), pow(smoothstep(0.42, 1.5, t), 1.4)) * (0.32 + t * t * 0.95);
}
// Gas turning faster near the middle. Two copies of the pattern take turns, so the winding never shows.
float gas(float r, float a) {
  float w = 1.9 / pow(r, 1.5);
  float s = 0.0;
  for (int k = 0; k < 2; k++) {
    float ph = fract(uTime / 26.0 + float(k) * 0.5);
    float t = (ph - 0.5) * 26.0;
    float an = a - w * t;
    vec2 q = vec2(cos(an), sin(an));
    float v = fb3(vec2(r * 4.2 + float(k) * 9.0, 0.0) + q * (1.3 + r * 0.3));
    float fine = fb3(vec2(r * 17.0, float(k) * 5.0) + q * r * 0.9);
    s += (v * 0.62 + fine * 0.62) * (1.0 - abs(ph * 2.0 - 1.0));
  }
  return s;
}
vec3 space(vec3 d, float wide) {
  vec3 col = vec3(0.004, 0.005, 0.011);
  float band = exp(-sq(dot(d, normalize(vec3(0.35, 1.0, 0.2))) * 2.6));
  float cl = fb(d.xy * 3.0 + d.z * 2.0);
  float du = fb(d.zy * 5.0 + 9.0 + d.x * 2.0);
  col += band * (vec3(0.10, 0.075, 0.13) * cl * cl * 2.2 + vec3(0.13, 0.06, 0.03) * smoothstep(0.5, 0.8, du) * cl);
  vec3 a = abs(d);
  vec2 uv = a.x > a.y && a.x > a.z ? d.yz / a.x + 3.0 : a.y > a.z ? d.xz / a.y + 9.0 : d.xy / a.z + 17.0;
  // A star is never smaller than what one point of the picture covers there. Where the hole draws the
  // sky together it grows dim instead of jumping from point to point: no glitter.
  float foot = clamp(wide, 0.0004, 0.2);
  for (int k = 0; k < 2; k++) {
    float sc = k == 0 ? 17.0 : 42.0;
    vec2 g = uv * sc, c = floor(g); float r = h1(c + float(k) * 7.0);
    vec2 o = vec2(h1(c + 11.0), h1(c + 27.0)) * 0.6 + 0.2;
    float l = length(fract(g) - o), size = k == 0 ? 0.05 : 0.075, soft = max(size, foot * sc * 1.3);
    float on = smoothstep(0.9, 1.0, r + band * 0.05);
    col += on * exp(-l * l / (soft * soft)) * min(1.0, size * size / (soft * soft)) * (k == 0 ? 0.42 : 0.2) * mix(vec3(0.7, 0.8, 1.0), vec3(1.0, 0.84, 0.68), h1(c + 5.0));
  }
  return col;
}
void main() {
  vec2 p = (vUv * 2.0 - 1.0) * vec2(uAspect, 1.0) * uTan;
  vec3 v = normalize(uCam * vec3(p, -1.0));
  vec3 x = uEye;
  vec3 hv = cross(x, v); float h2 = dot(hv, hv);
  vec3 col = vec3(0.0); float through = 1.0; float near = 1e3;
  bool gone = false;
  float jit = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); // even grain, never a clump
  // Straight to where light begins to bend, and past it when the ray never comes near.
  float toward = -dot(x, v), miss = sqrt(max(0.0, dot(x, x) - toward * toward));
  if (miss < 12.5) x += v * max(0.0, toward - sqrt(12.5 * 12.5 - miss * miss));
  else { v = normalize(v - normalize(x + v * toward) * (2.0 / miss)); x += v * 40.0; near = miss; }
  for (int i = 0; i < STEPS; i++) {
    float r = length(x);
    near = min(near, r);
    if (r < 1.0) { gone = true; break; }
    if (r > 13.0 && dot(x, v) > 0.0) break;
    float dt = clamp(r * 0.13, 0.035, 1.4) * (i == 0 ? 0.35 + jit : 1.0);
    // steps get short near the plane of the disc, so its thickness is not missed
    if (r < OUT + 1.0) dt = min(dt, max(0.05, abs(x.y) * 0.5 + 0.017 * r));
    float r2 = r * r; vec3 a1 = -1.5 * h2 / (r2 * r2 * r) * x;
    vec3 xm = x + v * dt * 0.5; vec3 vm = v + a1 * dt * 0.5; float m2 = dot(xm, xm);
    vec3 nx = x + vm * dt;
    v -= 1.5 * h2 / (m2 * m2 * sqrt(m2)) * dt * xm;
    float rr = length(nx.xz);
    float thick = 0.045 + 0.028 * rr;
    if (rr > IN * 0.9 && rr < OUT && abs(nx.y) < thick * 2.2) {
      float a = atan(nx.z, nx.x);
      float edge = smoothstep(IN * 0.92, IN * 1.12, rr) * smoothstep(OUT, OUT * 0.55, rr);
      float dens = gas(rr, a);
      dens = pow(smoothstep(0.34, 0.92, dens), 1.7) * edge * exp(-sq(nx.y / thick));
      // Speed of the gas: the side that comes toward us is brighter and whiter.
      float beta = 0.62 / sqrt(rr / IN) ;
      vec3 vel = normalize(vec3(nx.z, 0.0, -nx.x)) * beta;
      float dop = sqrt(1.0 - beta * beta) / (1.0 + dot(vel, normalize(v)));
      float grav = sqrt(max(0.05, 1.0 - 1.5 / rr));
      float temp = pow(IN / rr, 0.8) * dop * grav * 1.02;
      vec3 e = heat(min(temp, 1.12)) * pow(dop, 1.05);
      float da = atan(sin(a - uStar.x), cos(a - uStar.x));
      float tail = da > 0.0 ? exp(-da / uStar.w) : exp(-da * da * 60.0);
      float st = uStar.z * tail * exp(-sq((rr - uStar.y - max(0.0, da) * 0.35) * 4.6)) * exp(-sq(nx.y / thick * 1.4));
      e = mix(e, vec3(0.7, 0.87, 1.0) * (1.6 + 5.0 * tail), clamp(st * 1.6, 0.0, 1.0));
      dens = clamp(dens + st * 1.1, 0.0, 3.0);
      float al = 1.0 - exp(-dens * dt * 0.62 / thick);
      col += through * al * e * 0.8;
      through *= 1.0 - al * 0.93;
      if (through < 0.02) break;
    }
    x = nx;
  }
  vec3 out3 = normalize(v);
  vec3 change = max(abs(dFdx(out3)), abs(dFdy(out3)));
  float wide = max(change.x, max(change.y, change.z));
  if (!gone && through > 0.02) col += through * space(out3, wide);
  // light that grazes the ring glows a little on the lens
  col += vec3(1.0, 0.62, 0.3) * 0.007 / (0.06 + sq(near - 1.5)) * (gone ? 0.0 : 1.0);
  // Very bright gas keeps its colour and its threads instead of turning into one white patch.
  float most = max(col.r, max(col.g, col.b));
  col *= 1.0 / (1.0 + max(0.0, most - 0.5) * 0.85);
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;function r(e,t){let n=new Uint8Array(65536);for(let e=0;e<n.length;e+=1)n[e]=t.rnd()*256;let r=t.own(new e.DataTexture(n,256,256,e.RedFormat));return r.wrapS=r.wrapT=e.RepeatWrapping,r.magFilter=r.minFilter=e.LinearFilter,r.needsUpdate=!0,r}var i=i=>{let{THREE:a}=i,o=new a.Scene,s=new a.PerspectiveCamera(50,1,.1,10),c={uEye:{value:new a.Vector3},uCam:{value:new a.Matrix3},uAspect:{value:1},uTan:{value:Math.tan(25*Math.PI/180)},uTime:{value:0},uNoise:{value:r(a,i)},uStar:{value:new a.Vector4(0,20,0,.2)}},l=i.own(new a.BufferGeometry);l.setAttribute(`position`,new a.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3));let u=i.own(new a.ShaderMaterial({depthTest:!1,depthWrite:!1,defines:{STEPS:i.tier===`high`?128:i.tier===`medium`?100:72},uniforms:c,vertexShader:`varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`,fragmentShader:n})),d=new a.Mesh(l,u);d.frustumCulled=!1,o.add(d);let f=.6,p=.13,m=15,h={on:!1,a:0,r:0},g=new a.Object3D;return{scene:o,camera:s,exposure:1,maxPixels:i.tier===`high`?56e4:i.tier===`medium`?32e4:14e4,update(n){c.uTime.value=n.t*(.85+.15*n.pace);let r=t(1.8,n.dt);f+=((n.inside?n.px*.7:0)+.6+n.t*.018-f)*r,p+=((n.inside?.13+n.py*.42:.13+Math.sin(n.t*.07)*.05)-p)*r,g.position.set(Math.sin(f)*Math.cos(p),Math.sin(p),Math.cos(f)*Math.cos(p)).multiplyScalar(m),g.up.set(.13,1,0),g.lookAt(g.position.clone().multiplyScalar(2)),g.updateMatrix(),c.uEye.value.copy(g.position),c.uCam.value.setFromMatrix4(g.matrix),h.on&&(h.a-=1.9/h.r**1.5*n.dt*2.6,h.r-=n.dt*(.55+1.6/h.r),h.r<2.2&&(h.on=!1));let i=c.uStar.value;i.set(h.a%e,h.on?h.r:i.y,i.z+(+!!h.on-i.z)*t(h.on?3:1.6,n.dt),.1+Math.max(0,9-i.y)*.2)},resize(e,t){c.uAspect.value=e/Math.max(1,t),m=e/t>1.4?15:19},click(e){h.on=!0,h.r=9,h.a=Math.atan2(Math.cos(f),Math.sin(f))+e*.9,c.uStar.value.y=9}}};export{i as default};