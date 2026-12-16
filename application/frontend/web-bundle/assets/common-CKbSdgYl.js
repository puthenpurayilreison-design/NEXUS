function d(a){return`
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
`}const h=`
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
`;d(1);function g(a,t,e,i){const o=new Float32Array(t*3),s=new Float32Array(t);let c=i>>>0;const v=()=>(c=c*1664525+1013904223>>>0,c/4294967295);for(let r=0;r<t;r++){const l=e*(.72+v()*.55),p=v()*Math.PI*2,f=Math.acos(2*v()-1);o[r*3]=l*Math.sin(f)*Math.cos(p),o[r*3+1]=l*Math.sin(f)*Math.sin(p)*.62,o[r*3+2]=l*Math.cos(f)-e*.35,s[r]=v()*Math.PI*2}const n=new a.BufferGeometry;n.setAttribute("position",new a.BufferAttribute(o,3)),n.setAttribute("aPhase",new a.BufferAttribute(s,1));const m=new a.ShaderMaterial({transparent:!0,depthWrite:!1,blending:a.AdditiveBlending,uniforms:{uTime:{value:0},uOpacity:{value:1},uPixelRatio:{value:1}},vertexShader:`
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
    `}),u=new a.Points(n,m);return u.frustumCulled=!1,{points:u,setDensity(r){const l=Math.max(8,Math.floor(t*Math.min(1,Math.max(0,r))));n.setDrawRange(0,l)},dispose(){n.dispose(),m.dispose()}}}function y(a,t=64){const e=document.createElement("canvas");e.width=t,e.height=t;const i=e.getContext("2d"),o=i.createRadialGradient(t/2,t/2,0,t/2,t/2,t/2);return o.addColorStop(0,"rgba(255,255,255,1)"),o.addColorStop(.4,"rgba(255,255,255,0.45)"),o.addColorStop(1,"rgba(255,255,255,0)"),i.fillStyle=o,i.fillRect(0,0,t,t),new a.CanvasTexture(e)}function M(a){a.traverse(t=>{const e=t;e.geometry&&e.geometry.dispose();const i=e.material;if(i){const o=Array.isArray(i)?i:[i];for(const s of o){const c=s;for(const v of Object.keys(c)){const n=c[v]?.value;n&&typeof n.dispose=="function"&&n.isTexture&&n.dispose()}s.dispose()}}})}export{x as G,h as a,g as b,M as d,d as g,y as s};
