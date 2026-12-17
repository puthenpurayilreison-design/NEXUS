import{a3 as ee}from"./index-KHWlQ0qP.js";import{b as J,g as Q,d as te}from"./common-CKbSdgYl.js";import"./motion-ui-CI6GJQG6.js";const oe=12,ae=22,ie=4,ne=220,F=26;function Y(e,b,d,u,s,l,U){const w=b*d*2,a=new Float32Array(w*3),S=new Float32Array(w),G=new Float32Array(w),C=new Float32Array(w),P=[];let c=0;for(let m=0;m<b;m++){const g=m/b*Math.PI*2-Math.PI/2,N=Math.sin(g)*s,f=Math.cos(g)*l;for(let v=0;v<d;v++){const r=v/(d-1);for(const p of[-1,1])a[c*3]=N,a[c*3+1]=U-r*u,a[c*3+2]=f,S[c]=r,G[c]=m,C[c]=p,c++}for(let v=0;v<d-1;v++){const r=m*d*2+v*2;P.push(r,r+1,r+2,r+1,r+3,r+2)}}const n=new e.BufferGeometry;return n.setAttribute("position",new e.BufferAttribute(a,3)),n.setAttribute("aT",new e.BufferAttribute(S,1)),n.setAttribute("aRib",new e.BufferAttribute(G,1)),n.setAttribute("aSide",new e.BufferAttribute(C,1)),n.setIndex(P),n}const le=`
  attribute float aT;
  attribute float aRib;
  attribute float aSide;
  uniform float uTime;
  uniform float uSpeed;
  uniform float uContraction;
  uniform float uWidth;
  uniform float uRuffle;
  varying float vT;
  varying float vRib;
  varying float vSide;
  void main() {
    vT = aT;
    vRib = aRib;
    vSide = aSide;
    vec3 p = position;
    float phase = aRib * 5.1;
    float sway = sin(uTime * (1.15 + fract(aRib * 0.37) * 0.5) * uSpeed + aT * 3.4 + phase) * (0.16 + 0.1 * sin(uTime * 0.7 + phase));
    p.x += sway * aT * aT * 0.9;
    p.z += cos(uTime * (0.9 + fract(aRib * 0.61) * 0.4) * uSpeed + aT * 2.9 + phase * 1.3) * aT * aT * 0.35;
    // propulsion drag — tentacles trail the bell contraction
    p.y += uContraction * 0.14 * aT;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    // r43: both edges of every ribbon stood on the same line, so the triangles
    // had no area and the jellyfish was drawn without any tentacles. The width
    // is added facing the viewer; arms are ruffled along their edge.
    float taper = mix(1.0, 0.22, aT) * smoothstep(0.0, 0.06, aT + 0.03);
    float frill = 1.0 + uRuffle * sin(aT * 26.0 - uTime * 2.1 * uSpeed + phase + aSide * 0.9);
    mv.x += aSide * uWidth * taper * frill;
    gl_Position = projectionMatrix * mv;
  }
`,re=`
  varying float vT;
  varying float vRib;
  varying float vSide;
  uniform float uGlow;
  uniform float uPulse;
  uniform vec3 uTint;
  void main() {
    float fade = 1.0 - vT * 0.78;
    float bead = smoothstep(0.82, 1.0, sin(vT * 21.0 + vRib * 2.2) * 0.5 + 0.5) * 0.5;
    float glow = (0.42 + uPulse * 0.5) * uGlow;
    vec3 col = uTint * (0.75 + bead * 0.8);
    // Soft towards the edges: a strand, not a strip of paper.
    float body = 1.0 - smoothstep(0.35, 1.0, abs(vSide));
    float a = fade * glow * (0.55 + bead * 0.45) * (0.25 + body * 0.75);
    gl_FragColor = vec4(col, a);
  }
`,K=`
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
`,ue=e=>`
  ${Q(e)}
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
`;function de(e,b="high"){const d=b==="low"?.5:b==="medium"?.75:1,u=new e.Scene,s=new e.PerspectiveCamera(42,2.4,.1,40);s.position.set(0,0,3.6);const l={uTime:{value:0},uBreath:{value:0},uSpeed:{value:1},uGlow:{value:1},uCanal:{value:.8},uPulse:{value:0},uTint:{value:new e.Color("#59c8ff")},uMoodA:{value:new e.Color("#0a1428")}},U=new e.SphereGeometry(1.05,56,36,0,Math.PI*2,0,Math.PI*.62),w=new e.ShaderMaterial({vertexShader:K,fragmentShader:ue(d),uniforms:l,transparent:!0,depthWrite:!1,side:e.DoubleSide}),a=new e.Group;a.scale.setScalar(.76),a.position.y=.2,a.rotation.x=.3,u.add(a);const S=new e.Mesh(U,w);S.position.y=.35,a.add(S);const G=new e.ShaderMaterial({vertexShader:K,fragmentShader:`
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
    `,uniforms:l,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.FrontSide}),C=new e.SphereGeometry(.82,40,26,0,Math.PI*2,0,Math.PI*.58),P=new e.Mesh(C,G);P.position.y=.42,a.add(P);const c=Y(e,oe,ae,1.75,.74,.5,-.3),n={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.017},uRuffle:{value:0},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#6fd4ff")}},m=new e.ShaderMaterial({vertexShader:le,fragmentShader:re,uniforms:n,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide}),g=new e.Mesh(c,m);g.position.y=.3,g.frustumCulled=!1,a.add(g);const N=Y(e,ie,22,1.3,.17,.12,-.05),f={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.062},uRuffle:{value:.42},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#a8e9ff")}},v=m.clone();v.uniforms=f;const r=new e.Mesh(N,v);r.position.y=.32,r.frustumCulled=!1,a.add(r);const p=J(e,ne,3.6,5366513);p.points.position.z=.4,u.add(p.points);const V=new e.BufferGeometry,B=new Float32Array(F*3),O=new Float32Array(F);for(let t=0;t<F;t++)B[t*3]=Math.sin(t*7.3)*.5*1.8,B[t*3+1]=-2.2+t/F*4.6,B[t*3+2]=.6+Math.cos(t*3.1)*.7,O[t]=t*1.37;V.setAttribute("position",new e.BufferAttribute(B,3)),V.setAttribute("aPhase",new e.BufferAttribute(O,1));const q=new e.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uOpacity:{value:.8},uPixelRatio:{value:1}},vertexShader:`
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
    `}),L=new e.Points(V,q);L.frustumCulled=!1,u.add(L);const I={uTime:{value:0},uAmount:{value:0}},Z=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide,uniforms:I,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      ${Q(d)}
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
    `}),x=new e.Mesh(new e.PlaneGeometry(6.4,2.6,1,1),Z);x.position.set(0,-.1,-1.9),x.rotation.z=-.14,x.visible=!1,u.add(x);const A=J(e,90,4.4,10123229);u.add(A.points);let i=0,W=0,j=0;const y={r:0,g:0,b:0};return{id:"jellyfish",scene:u,camera:s,update(t,h,o){i=h;const T=o.speedMul,R=Math.sin(i/3.4*Math.PI*2)*.5+.5,z=.5+.5*Math.sin(i*2.4),M=o.mood.glow*(.9+.35*(o.intensity==="quiet"?.3:z*.7)),_=R;l.uTime.value=i,l.uBreath.value=_,l.uSpeed.value=T,l.uGlow.value=M,l.uCanal.value=o.phaseId==="pulse-awakening"?1.25:.8,l.uPulse.value=z,y.r=Math.round(o.mood.tintB[0]),y.g=Math.round(o.mood.tintB[1]),y.b=Math.round(o.mood.tintB[2]),l.uMoodA.value.setRGB(y.r/255,y.g/255,y.b/255),n.uTime.value=i,n.uSpeed.value=T,n.uContraction.value=_,n.uGlow.value=M,n.uPulse.value=z,f.uTime.value=i,f.uSpeed.value=T,f.uContraction.value=_,f.uGlow.value=M,f.uPulse.value=z;const k=.14,X=u;X.position.x=Math.sin(i*.16)*k+Math.sin(i*.043)*k*.6,X.position.y=Math.sin(i*.11+1.2)*k*.7,a.position.y=.2+_*.05,a.rotation.z=Math.sin(i*.23)*.09,a.rotation.y=i*.09,p.setDensity(Math.min(1,o.envMul*.72)),p.points.geometry.getAttribute("aPhase");const H=p.points.material;H.uniforms.uTime.value=i,q.uniforms.uTime.value=i,A.points.visible=o.mood.id==="deep-cosmos"||o.mood.id==="aurora-reverie";const E=A.points.material;E.uniforms.uTime.value=i,A.setDensity(.6*Math.min(1.4,o.envMul));const $=o.fusion==="aurora-ribbon"&&ee["aurora-ribbon"].scenes.includes("jellyfish");x.visible=$&&o.fusionT>.01,I.uTime.value=i,I.uAmount.value=$?o.fusionT:0;const D=o.fusion==="biolum-bloom"?o.fusionT:0;l.uGlow.value=M*(1+D*.8),n.uGlow.value=M*(1+D*.6),f.uGlow.value=M*(1+D*.6),s.position.x+=(W*.3-s.position.x)*Math.min(1,t*2.4),s.position.y+=(j*.18+.05-s.position.y)*Math.min(1,t*2.4),s.lookAt(0,.1,0)},resize(t,h){s.aspect=Math.max(.4,t/Math.max(1,h)),s.updateProjectionMatrix()},pointer(t,h){W=t,j=h},click(t,h,o,T){W=t/Math.max(1,o)*2-1,j=-(h/Math.max(1,T)*2-1),l.uBreath.value=1},dispose(){te(u),p.dispose(),A.dispose(),u.clear()}}}export{de as buildJellyfish3d};
