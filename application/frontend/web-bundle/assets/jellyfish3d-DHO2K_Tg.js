import{L as E}from"./index-CzI7JUvD.js";import{b as $,g as K,d as ee}from"./common-CKbSdgYl.js";import"./motion-ui-pHN1nZT8.js";const te=12,oe=22,ae=4,ie=220,F=26;function J(e,p,f,n,u,l,U){const h=p*f*2,d=new Float32Array(h*3),A=new Float32Array(h),T=new Float32Array(h),g=new Float32Array(h),G=[];let i=0;for(let c=0;c<p;c++){const C=c/p*Math.PI*2-Math.PI/2,m=Math.sin(C)*u,B=Math.cos(C)*l;for(let s=0;s<f;s++){const a=s/(f-1);for(const M of[-1,1])d[i*3]=m,d[i*3+1]=U-a*1.9,d[i*3+2]=B,A[i]=a,T[i]=c,g[i]=M,i++}for(let s=0;s<f-1;s++){const a=c*f*2+s*2;G.push(a,a+1,a+2,a+1,a+3,a+2)}}const v=new e.BufferGeometry;return v.setAttribute("position",new e.BufferAttribute(d,3)),v.setAttribute("aT",new e.BufferAttribute(A,1)),v.setAttribute("aRib",new e.BufferAttribute(T,1)),v.setAttribute("aSide",new e.BufferAttribute(g,1)),v.setIndex(G),v}const ne=`
  attribute float aT;
  attribute float aRib;
  attribute float aSide;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uContraction;
  varying float vT;
  varying float vRib;
  void main() {
    vT = aT;
    vRib = aRib;
    vec3 p = position;
    float phase = aRib * 5.1;
    float sway = sin(uTime * (1.15 + fract(aRib * 0.37) * 0.5) * uSpeed + aT * 3.4 + phase) * (0.16 + 0.1 * sin(uTime * 0.7 + phase));
    p.x += sway * aT * aT * 0.9;
    p.z += cos(uTime * (0.9 + fract(aRib * 0.61) * 0.4) * uSpeed + aT * 2.9 + phase * 1.3) * aT * aT * 0.35;
    // propulsion drag — tentacles trail the bell contraction
    p.y += uContraction * 0.14 * aT;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_Position = projectionMatrix * mv;
  }
`,le=`
  varying float vT;
  varying float vRib;
  uniform float uGlow;
  uniform float uPulse;
  uniform vec3 uTint;
  void main() {
    float fade = 1.0 - vT * 0.78;
    float bead = smoothstep(0.82, 1.0, sin(vT * 21.0 + vRib * 2.2) * 0.5 + 0.5) * 0.5;
    float glow = (0.42 + uPulse * 0.5) * uGlow;
    vec3 col = uTint * (0.75 + bead * 0.8);
    float a = fade * glow * (0.55 + bead * 0.45);
    gl_FragColor = vec4(col, a);
  }
`,Y=`
  uniform float uTime;
  uniform float uBreath;
  uniform float uSpeed;
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vView;
  void main() {
    vec3 p = position;
    // bell contraction: radial squeeze + vertical squash with soft easing by height
    float h = clamp(p.y, 0.0, 1.6);
    float squeeze = 1.0 - uBreath * 0.16 * smoothstep(1.4, 0.2, h);
    p.xz *= squeeze;
    p.y *= 1.0 - uBreath * 0.10 * smoothstep(0.4, 1.5, h);
    // gentle vertex ripple near the margin
    float marg = smoothstep(0.6, 0.0, h);
    p.xz *= 1.0 + marg * 0.05 * sin(uTime * 2.2 * uSpeed + atan(p.z, p.x) * 6.0);
    vNormal = normalize(normalMatrix * normal);
    vPos = p;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vView = -mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`,re=e=>`
  ${K(e)}
  varying vec3 vNormal;
  varying vec3 vPos;
  varying vec3 vView;
  uniform float uTime;
  uniform float uGlow;
  uniform float uCanal;
  uniform float uPulse;
  uniform vec3 uTint;
  uniform vec3 uMoodA;
  void main() {
    vec3 n = normalize(vNormal);
    vec3 v = normalize(vView);
    float ndv = abs(dot(n, v));
    float fres = pow(1.0 - ndv, 2.6);
    // radial canals — 12 channels with travelling bright packets
    float ang = atan(vPos.z, vPos.x);
    float canal = pow(abs(sin(ang * 6.0)), 3.0);
    float packet = smoothstep(0.0, 1.0, sin(vPos.y * 3.0 - uTime * 1.6 + canal * 2.0) * 0.5 + 0.5);
    // pseudo-subsurface: backlight wrap + inner scatter
    vec3 lightDir = normalize(vec3(0.35, 0.9, 0.5));
    float wrap = pow(clamp(dot(n, -lightDir) * 0.5 + 0.62, 0.0, 1.0), 2.2);
    float inner = nvtFbm(vPos * 2.2 + vec3(0.0, -uTime * 0.14, 0.0), 3.0);
    vec3 base = uTint * (0.30 + inner * 0.30) + uMoodA * 0.12;
    vec3 col = base + uTint * wrap * 0.5 + vec3(0.85, 0.95, 1.0) * fres * 0.85;
    col += uTint * canal * packet * uCanal * (0.9 + uPulse * 0.9) * uGlow;
    float alpha = 0.16 + fres * 0.5 + wrap * 0.16 + canal * packet * uCanal * 0.16 * uGlow;
    gl_FragColor = vec4(col, clamp(alpha, 0.05, 0.92));
  }
`;function me(e,p="high"){const f=p==="low"?.5:p==="medium"?.75:1,n=new e.Scene,u=new e.PerspectiveCamera(42,2.4,.1,40);u.position.set(0,0,3.6);const l={uTime:{value:0},uBreath:{value:0},uSpeed:{value:1},uGlow:{value:1},uCanal:{value:.8},uPulse:{value:0},uTint:{value:new e.Color("#59c8ff")},uMoodA:{value:new e.Color("#0a1428")}},U=new e.SphereGeometry(1.05,56,36,0,Math.PI*2,0,Math.PI*.62),h=new e.ShaderMaterial({vertexShader:Y,fragmentShader:re(f),uniforms:l,transparent:!0,depthWrite:!1,side:e.DoubleSide}),d=new e.Mesh(U,h);d.position.y=.35,n.add(d);const A=new e.ShaderMaterial({vertexShader:Y,fragmentShader:`
      varying vec3 vNormal;
      varying vec3 vPos;
      varying vec3 vView;
      uniform float uGlow;
      uniform float uPulse;
      uniform vec3 uTint;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(vView);
        float core = pow(clamp(dot(n, v), 0.0, 1.0), 2.0);
        vec3 col = uTint * (0.5 + core * 0.7) * (1.0 + uPulse * 0.7) * uGlow;
        gl_FragColor = vec4(col, 0.14 + core * 0.22 * uGlow);
      }
    `,uniforms:l,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.FrontSide}),T=new e.SphereGeometry(.82,40,26,0,Math.PI*2,0,Math.PI*.58),g=new e.Mesh(T,A);g.position.y=.42,n.add(g);const G=J(e,te,oe,.02,.62,.2,-.16),i={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#6fd4ff")}},v=new e.ShaderMaterial({vertexShader:ne,fragmentShader:le,uniforms:i,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide}),c=new e.Mesh(G,v);c.position.y=.3,c.frustumCulled=!1,n.add(c);const C=J(e,ae,16,.06,.16,.06,-.1),m={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#a8e9ff")}},B=v.clone();B.uniforms=m;const s=new e.Mesh(C,B);s.position.y=.32,s.frustumCulled=!1,n.add(s);const a=$(e,ie,3.6,5366513);a.points.position.z=.4,n.add(a.points);const M=new e.BufferGeometry,z=new Float32Array(F*3),k=new Float32Array(F);for(let o=0;o<F;o++)z[o*3]=Math.sin(o*7.3)*.5*1.8,z[o*3+1]=-2.2+o/F*4.6,z[o*3+2]=.6+Math.cos(o*3.1)*.7,k[o]=o*1.37;M.setAttribute("position",new e.BufferAttribute(z,3)),M.setAttribute("aPhase",new e.BufferAttribute(k,1));const D=new e.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uOpacity:{value:.8},uPixelRatio:{value:1}},vertexShader:`
      attribute float aPhase;
      varying float vA;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 p = position;
        p.y = mod(p.y + uTime * (0.22 + fract(aPhase) * 0.2), 4.8) - 2.3;
        p.x += sin(uTime * 1.7 + aPhase) * 0.08;
        vA = smoothstep(2.4, 2.0, p.y) * smoothstep(-2.3, -1.6, p.y);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (2.0 + fract(aPhase * 2.3) * 3.0) * uPixelRatio;
      }
    `,fragmentShader:`
      varying float vA;
      uniform float uOpacity;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float ring = smoothstep(1.0, 0.72, d) - smoothstep(0.62, 0.3, d);
        float a = (ring * 0.8 + smoothstep(1.0, 0.2, d) * 0.12) * vA * uOpacity;
        gl_FragColor = vec4(0.78, 0.9, 1.0, a);
      }
    `}),O=new e.Points(M,D);O.frustumCulled=!1,n.add(O);const N={uTime:{value:0},uAmount:{value:0}},Q=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide,uniforms:N,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      ${K(f)}
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        float band = sin((vUv.y + nvtNoise(vec3(vUv.x * 3.0, uTime * 0.14, 2.0)) * 0.24) * 9.0);
        float body = pow(0.5 + 0.5 * band, 3.0);
        float edge = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        float horiz = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        vec3 col = mix(vec3(0.15, 0.85, 0.6), vec3(0.4, 0.5, 1.0), vUv.x);
        gl_FragColor = vec4(col, body * edge * horiz * 0.34 * uAmount);
      }
    `}),y=new e.Mesh(new e.PlaneGeometry(6.4,2.6,1,1),Q);y.position.set(0,-.1,-1.9),y.rotation.z=-.14,y.visible=!1,n.add(y);const P=$(e,90,4.4,10123229);n.add(P.points);let r=0,L=0,W=0;const b={r:0,g:0,b:0};return{id:"jellyfish",scene:n,camera:u,update(o,S,t){r=S;const x=t.speedMul,Z=Math.sin(r/3.4*Math.PI*2)*.5+.5,_=.5+.5*Math.sin(r*2.4),w=t.mood.glow*(.9+.35*(t.intensity==="quiet"?.3:_*.7)),V=Z;l.uTime.value=r,l.uBreath.value=V,l.uSpeed.value=x,l.uGlow.value=w,l.uCanal.value=t.phaseId==="pulse-awakening"?1.25:.8,l.uPulse.value=_,b.r=Math.round(t.mood.tintB[0]),b.g=Math.round(t.mood.tintB[1]),b.b=Math.round(t.mood.tintB[2]),l.uMoodA.value.setRGB(b.r/255,b.g/255,b.b/255),i.uTime.value=r,i.uSpeed.value=x,i.uContraction.value=V,i.uGlow.value=w,i.uPulse.value=_,m.uTime.value=r,m.uSpeed.value=x,m.uContraction.value=V,m.uGlow.value=w,m.uPulse.value=_;const I=.14,q=n;q.position.x=Math.sin(r*.16)*I+Math.sin(r*.043)*I*.6,q.position.y=Math.sin(r*.11+1.2)*I*.7,a.setDensity(Math.min(1,t.envMul*.72)),a.points.geometry.getAttribute("aPhase");const R=a.points.material;R.uniforms.uTime.value=r,D.uniforms.uTime.value=r,P.points.visible=t.mood.id==="deep-cosmos"||t.mood.id==="aurora-reverie";const H=P.points.material;H.uniforms.uTime.value=r,P.setDensity(.6*Math.min(1.4,t.envMul));const X=t.fusion==="aurora-ribbon"&&E["aurora-ribbon"].scenes.includes("jellyfish");y.visible=X&&t.fusionT>.01,N.uTime.value=r,N.uAmount.value=X?t.fusionT:0;const j=t.fusion==="biolum-bloom"?t.fusionT:0;l.uGlow.value=w*(1+j*.8),i.uGlow.value=w*(1+j*.6),m.uGlow.value=w*(1+j*.6),u.position.x+=(L*.3-u.position.x)*Math.min(1,o*2.4),u.position.y+=(W*.18+.05-u.position.y)*Math.min(1,o*2.4),u.lookAt(0,.1,0)},resize(o,S){u.aspect=Math.max(.4,o/Math.max(1,S)),u.updateProjectionMatrix()},click(o,S,t,x){L=o/Math.max(1,t)*2-1,W=-(S/Math.max(1,x)*2-1),l.uBreath.value=1},dispose(){ee(n),a.dispose(),P.dispose(),n.clear()}}}export{me as buildJellyfish3d};
