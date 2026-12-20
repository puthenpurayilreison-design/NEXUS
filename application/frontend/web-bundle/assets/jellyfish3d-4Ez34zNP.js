import{ac as oe}from"./index-ecqLH9sM.js";import{b as Q,g as H,d as ae,m as ie}from"./common-rlDQXjyF.js";import"./motion-ui-yjzfl0Ck.js";const ne=12,re=22,le=4,ue=220,_=26;function Z(e,b,f,u,s,r,F){const w=b*f*2,a=new Float32Array(w*3),S=new Float32Array(w),T=new Float32Array(w),G=new Float32Array(w),P=[];let c=0;for(let m=0;m<b;m++){const g=m/b*Math.PI*2-Math.PI/2,U=Math.sin(g)*s,d=Math.cos(g)*r;for(let v=0;v<f;v++){const n=v/(f-1);for(const p of[-1,1])a[c*3]=U,a[c*3+1]=F-n*u,a[c*3+2]=d,S[c]=n,T[c]=m,G[c]=p,c++}for(let v=0;v<f-1;v++){const n=m*f*2+v*2;P.push(n,n+1,n+2,n+1,n+3,n+2)}}const i=new e.BufferGeometry;return i.setAttribute("position",new e.BufferAttribute(a,3)),i.setAttribute("aT",new e.BufferAttribute(S,1)),i.setAttribute("aRib",new e.BufferAttribute(T,1)),i.setAttribute("aSide",new e.BufferAttribute(G,1)),i.setIndex(P),i}const se=`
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
`,ve=`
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
`,R=`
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
`,ce=e=>`
  ${H(e)}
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
`;function pe(e,b="high"){const f=b==="low"?.5:b==="medium"?.75:1,u=new e.Scene,s=new e.PerspectiveCamera(42,2.4,.1,40);s.position.set(0,0,3.6);const r={uTime:{value:0},uBreath:{value:0},uSpeed:{value:1},uGlow:{value:1},uCanal:{value:.8},uPulse:{value:0},uTint:{value:new e.Color("#59c8ff")},uMoodA:{value:new e.Color("#0a1428")}},F=new e.SphereGeometry(1.05,56,36,0,Math.PI*2,0,Math.PI*.62),w=new e.ShaderMaterial({vertexShader:R,fragmentShader:ce(f),uniforms:r,transparent:!0,depthWrite:!1,side:e.DoubleSide}),a=new e.Group;a.scale.setScalar(.76),a.position.y=.2,a.rotation.x=.3,u.add(a);const S=new e.Mesh(F,w);S.position.y=.35,a.add(S);const T=new e.ShaderMaterial({vertexShader:R,fragmentShader:`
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
    `,uniforms:r,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.FrontSide}),G=new e.SphereGeometry(.82,40,26,0,Math.PI*2,0,Math.PI*.58),P=new e.Mesh(G,T);P.position.y=.42,a.add(P);const c=Z(e,ne,re,1.75,.74,.5,-.3),i={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.017},uRuffle:{value:0},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#6fd4ff")}},m=new e.ShaderMaterial({vertexShader:se,fragmentShader:ve,uniforms:i,transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide}),g=new e.Mesh(c,m);g.position.y=.3,g.frustumCulled=!1,a.add(g);const U=Z(e,le,22,1.3,.17,.12,-.05),d={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.062},uRuffle:{value:.42},uGlow:{value:1},uPulse:{value:0},uTint:{value:new e.Color("#a8e9ff")}},v=m.clone();v.uniforms=d;const n=new e.Mesh(U,v);n.position.y=.32,n.frustumCulled=!1,a.add(n);const p=Q(e,ue,3.6,5366513);p.points.position.z=.4,u.add(p.points);const N=new e.BufferGeometry,C=new Float32Array(_*3),D=new Float32Array(_);for(let t=0;t<_;t++)C[t*3]=Math.sin(t*7.3)*.5*1.8,C[t*3+1]=-2.2+t/_*4.6,C[t*3+2]=.6+Math.cos(t*3.1)*.7,D[t]=t*1.37;N.setAttribute("position",new e.BufferAttribute(C,3)),N.setAttribute("aPhase",new e.BufferAttribute(D,1));const q=new e.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uOpacity:{value:.8},uPixelRatio:{value:1}},vertexShader:`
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
    `}),L=new e.Points(N,q);L.frustumCulled=!1,u.add(L);const V={uTime:{value:0},uAmount:{value:0}},E=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide,uniforms:V,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      ${H(f)}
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
    `}),x=new e.Mesh(new e.PlaneGeometry(6.4,2.6,1,1),E);x.position.set(0,-.1,-1.9),x.rotation.z=-.14,x.visible=!1,u.add(x);const A=Q(e,90,4.4,10123229);u.add(A.points);let l=0;const I=ie();let W=0,j=0;const y={r:0,g:0,b:0};return{id:"jellyfish",scene:u,camera:s,update(t,h,o){l=h;const ee=Math.sin(l/3.4*Math.PI*2)*.5+.5,B=.5+.5*Math.sin(l*2.4),M=o.mood.glow*(.9+.35*(.3+(B*.7-.3)*I.to("lively",o.intensity==="quiet"?0:1,t))),z=ee;r.uTime.value=o.flow,r.uBreath.value=z,r.uGlow.value=M,r.uCanal.value=I.to("canal",o.phaseId==="pulse-awakening"?1.25:.8,t),r.uPulse.value=B,y.r=Math.round(o.mood.tintB[0]),y.g=Math.round(o.mood.tintB[1]),y.b=Math.round(o.mood.tintB[2]),r.uMoodA.value.setRGB(y.r/255,y.g/255,y.b/255),i.uTime.value=o.flow,i.uContraction.value=z,i.uGlow.value=M,i.uPulse.value=B,d.uTime.value=o.flow,d.uContraction.value=z,d.uGlow.value=M,d.uPulse.value=B;const k=.14,$=u;$.position.x=Math.sin(l*.16)*k+Math.sin(l*.043)*k*.6,$.position.y=Math.sin(l*.11+1.2)*k*.7,a.position.y=.2+z*.05,a.rotation.z=Math.sin(l*.23)*.09,a.rotation.y=l*.09,p.setDensity(Math.min(1,o.envMul*.72)),p.points.geometry.getAttribute("aPhase");const te=p.points.material;te.uniforms.uTime.value=l,q.uniforms.uTime.value=l;const J=A.points.material;J.uniforms.uTime.value=l;const Y=I.to("stars",o.mood.id==="deep-cosmos"||o.mood.id==="aurora-reverie"?1:0,t);J.uniforms.uOpacity.value=Y,A.points.visible=Y>.01,A.setDensity(.6*Math.min(1.4,o.envMul));const K=o.fusion==="aurora-ribbon"&&oe["aurora-ribbon"].scenes.includes("jellyfish");x.visible=K&&o.fusionT>.01,V.uTime.value=l,V.uAmount.value=K?o.fusionT:0;const O=o.fusion==="biolum-bloom"?o.fusionT:0;r.uGlow.value=M*(1+O*.8),i.uGlow.value=M*(1+O*.6),d.uGlow.value=M*(1+O*.6),s.position.x+=(W*.3-s.position.x)*Math.min(1,t*2.4),s.position.y+=(j*.18+.05-s.position.y)*Math.min(1,t*2.4),s.lookAt(0,.1,0)},resize(t,h){s.aspect=Math.max(.4,t/Math.max(1,h)),s.updateProjectionMatrix()},pointer(t,h){W=t,j=h},click(t,h,o,X){W=t/Math.max(1,o)*2-1,j=-(h/Math.max(1,X)*2-1),r.uBreath.value=1},dispose(){ae(u),p.dispose(),A.dispose(),u.clear()}}}export{pe as buildJellyfish3d};
