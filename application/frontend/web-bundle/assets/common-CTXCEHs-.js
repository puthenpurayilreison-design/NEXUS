function e(e){return`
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
    for (float i = 0.0; i < ${Math.max(1,Math.min(4,Math.round(4*e))).toFixed(1)}; i++) {
      if (i >= oct) break;
      sum += nvtNoise(p) * amp;
      p *= 2.07;
      amp *= 0.5;
    }
    return sum;
  }
`}var t=`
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
`,n=`
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vWorldPos;
  uniform vec3 uLightDir;
  uniform vec3 uCamPos;
  uniform float uTime;
`;e(1);function r(){let e=new Map,t=0,n=0;return{to(t,n,r,i=1.1){let a=e.get(t),o=a===void 0?n:a+(n-a)*(1-Math.exp(-i*r));return e.set(t,o),o},kick(){t=1},kickNow(e){return t*=Math.exp(-1.6*e),n+=(t-n)*(1-Math.exp(-7*e))}}}function i(e,t,n,r){let i=new Float32Array(t*3),a=new Float32Array(t),o=r>>>0,s=()=>(o=o*1664525+0x3c6ef35f>>>0)/0xffffffff;for(let e=0;e<t;e++){let t=n*(.72+s()*.55),r=s()*Math.PI*2,o=Math.acos(2*s()-1);i[e*3]=t*Math.sin(o)*Math.cos(r),i[e*3+1]=t*Math.sin(o)*Math.sin(r)*.62,i[e*3+2]=t*Math.cos(o)-n*.35,a[e]=s()*Math.PI*2}let c=new e.BufferGeometry;c.setAttribute(`position`,new e.BufferAttribute(i,3)),c.setAttribute(`aPhase`,new e.BufferAttribute(a,1));let l=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,uniforms:{uTime:{value:0},uOpacity:{value:1},uPixelRatio:{value:1}},vertexShader:`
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
    `}),u=new e.Points(c,l);return u.frustumCulled=!1,{points:u,setDensity(e){let n=Math.max(8,Math.floor(t*Math.min(1,Math.max(0,e))));c.setDrawRange(0,n)},dispose(){c.dispose(),l.dispose()}}}function a(e,t=64){let n=document.createElement(`canvas`);n.width=t,n.height=t;let r=n.getContext(`2d`),i=r.createRadialGradient(t/2,t/2,0,t/2,t/2,t/2);return i.addColorStop(0,`rgba(255,255,255,1)`),i.addColorStop(.4,`rgba(255,255,255,0.45)`),i.addColorStop(1,`rgba(255,255,255,0)`),r.fillStyle=i,r.fillRect(0,0,t,t),new e.CanvasTexture(n)}function o(e){e.traverse(e=>{let t=e;t.geometry&&t.geometry.dispose();let n=t.material;if(n){let e=Array.isArray(n)?n:[n];for(let t of e){let e=t;for(let t of Object.keys(e)){let n=e[t]?.value;n&&typeof n.dispose==`function`&&n.isTexture&&n.dispose()}t.dispose()}}})}export{n as a,a as i,o as n,t as o,r,e as s,i as t};