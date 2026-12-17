function h(a){return`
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
    for (float i = 0.0; i < ${Math.max(1,Math.min(4,Math.round(4*a))).toFixed(1)}; i++) {
      if (i >= oct) break;
      sum += nvtNoise(p) * amp;
      p *= 2.07;
      amp *= 0.5;
    }
    return sum;
  }
`}const d=`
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
`,x=`
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vWorldPos;
  uniform vec3 uLightDir;
  uniform vec3 uCamPos;
  uniform float uTime;
`;h(1);function g(){const a=new Map;let t=0,o=0;return{to(e,i,s,c=1.1){const r=a.get(e),n=r===void 0?i:r+(i-r)*(1-Math.exp(-c*s));return a.set(e,n),n},kick(){t=1},kickNow(e){return t*=Math.exp(-1.6*e),o+=(t-o)*(1-Math.exp(-7*e)),o}}}function y(a,t,o,e){const i=new Float32Array(t*3),s=new Float32Array(t);let c=e>>>0;const r=()=>(c=c*1664525+1013904223>>>0,c/4294967295);for(let v=0;v<t;v++){const l=o*(.72+r()*.55),p=r()*Math.PI*2,f=Math.acos(2*r()-1);i[v*3]=l*Math.sin(f)*Math.cos(p),i[v*3+1]=l*Math.sin(f)*Math.sin(p)*.62,i[v*3+2]=l*Math.cos(f)-o*.35,s[v]=r()*Math.PI*2}const n=new a.BufferGeometry;n.setAttribute("position",new a.BufferAttribute(i,3)),n.setAttribute("aPhase",new a.BufferAttribute(s,1));const m=new a.ShaderMaterial({transparent:!0,depthWrite:!1,blending:a.AdditiveBlending,uniforms:{uTime:{value:0},uOpacity:{value:1},uPixelRatio:{value:1}},vertexShader:`
      attribute float aPhase;
      varying float vTwinkle;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vTwinkle = 0.45 + 0.55 * sin(uTime * (0.6 + fract(aPhase) * 1.4) + aPhase);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.4 + fract(aPhase * 3.7) * 2.6) * uPixelRatio;
      }
    `,fragmentShader:`
      varying float vTwinkle;
      uniform float uOpacity;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float a = smoothstep(1.0, 0.1, d) * vTwinkle * uOpacity;
        gl_FragColor = vec4(0.84, 0.9, 1.0, a);
      }
    `}),u=new a.Points(n,m);return u.frustumCulled=!1,{points:u,setDensity(v){const l=Math.max(8,Math.floor(t*Math.min(1,Math.max(0,v))));n.setDrawRange(0,l)},dispose(){n.dispose(),m.dispose()}}}function M(a,t=64){const o=document.createElement("canvas");o.width=t,o.height=t;const e=o.getContext("2d"),i=e.createRadialGradient(t/2,t/2,0,t/2,t/2,t/2);return i.addColorStop(0,"rgba(255,255,255,1)"),i.addColorStop(.4,"rgba(255,255,255,0.45)"),i.addColorStop(1,"rgba(255,255,255,0)"),e.fillStyle=i,e.fillRect(0,0,t,t),new a.CanvasTexture(o)}function w(a){a.traverse(t=>{const o=t;o.geometry&&o.geometry.dispose();const e=o.material;if(e){const i=Array.isArray(e)?e:[e];for(const s of i){const c=s;for(const r of Object.keys(c)){const n=c[r]?.value;n&&typeof n.dispose=="function"&&n.isTexture&&n.dispose()}s.dispose()}}})}export{x as G,d as a,y as b,w as d,h as g,g as m,M as s};
