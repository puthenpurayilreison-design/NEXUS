import{t as e}from"./nvtPhaseGraphs-Cpr54MOw.js";import{n as t,r as n,s as r,t as i}from"./common-CTXCEHs-.js";var a=12,o=22,s=4,c=220,l=26;function u(e,t,n,r,i,a,o){let s=t*n*2,c=new Float32Array(s*3),l=new Float32Array(s),u=new Float32Array(s),d=new Float32Array(s),f=[],p=0;for(let e=0;e<t;e++){let s=e/t*Math.PI*2-Math.PI/2,m=Math.sin(s)*i,h=Math.cos(s)*a;for(let t=0;t<n;t++){let i=t/(n-1);for(let t of[-1,1])c[p*3]=m,c[p*3+1]=o-i*r,c[p*3+2]=h,l[p]=i,u[p]=e,d[p]=t,p++}for(let t=0;t<n-1;t++){let r=e*n*2+t*2;f.push(r,r+1,r+2,r+1,r+3,r+2)}}let m=new e.BufferGeometry;return m.setAttribute(`position`,new e.BufferAttribute(c,3)),m.setAttribute(`aT`,new e.BufferAttribute(l,1)),m.setAttribute(`aRib`,new e.BufferAttribute(u,1)),m.setAttribute(`aSide`,new e.BufferAttribute(d,1)),m.setIndex(f),m}var d=`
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
`,f=`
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
`,p=`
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
`,m=e=>`
  ${r(e)}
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
    float ndv = min(1.0, abs(dot(n, v)));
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
`;function h(h,g=`high`){let _=g===`low`?.5:g===`medium`?.75:1,v=new h.Scene,y=new h.PerspectiveCamera(42,2.4,.1,40);y.position.set(0,0,3.6);let b={uTime:{value:0},uBreath:{value:0},uSpeed:{value:1},uGlow:{value:1},uCanal:{value:.8},uPulse:{value:0},uTint:{value:new h.Color(`#59c8ff`)},uMoodA:{value:new h.Color(`#0a1428`)}},x=new h.SphereGeometry(1.05,56,36,0,Math.PI*2,0,Math.PI*.62),S=new h.ShaderMaterial({vertexShader:p,fragmentShader:m(_),uniforms:b,transparent:!0,depthWrite:!1,side:h.DoubleSide}),C=new h.Group;C.scale.setScalar(.76),C.position.y=.2,C.rotation.x=.3,v.add(C);let w=new h.Mesh(x,S);w.position.y=.35,C.add(w);let T=new h.ShaderMaterial({vertexShader:p,fragmentShader:`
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
    `,uniforms:b,transparent:!0,depthWrite:!1,blending:h.AdditiveBlending,side:h.FrontSide}),E=new h.SphereGeometry(.82,40,26,0,Math.PI*2,0,Math.PI*.58),D=new h.Mesh(E,T);D.position.y=.42,C.add(D);let O=u(h,a,o,1.75,.74,.5,-.3),k={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.017},uRuffle:{value:0},uGlow:{value:1},uPulse:{value:0},uTint:{value:new h.Color(`#6fd4ff`)}},A=new h.ShaderMaterial({vertexShader:d,fragmentShader:f,uniforms:k,transparent:!0,depthWrite:!1,blending:h.AdditiveBlending,side:h.DoubleSide}),j=new h.Mesh(O,A);j.position.y=.3,j.frustumCulled=!1,C.add(j);let M=u(h,s,22,1.3,.17,.12,-.05),N={uTime:{value:0},uSpeed:{value:1},uContraction:{value:0},uWidth:{value:.062},uRuffle:{value:.42},uGlow:{value:1},uPulse:{value:0},uTint:{value:new h.Color(`#a8e9ff`)}},P=A.clone();P.uniforms=N;let F=new h.Mesh(M,P);F.position.y=.32,F.frustumCulled=!1,C.add(F);let I=i(h,c,3.6,5366513);I.points.position.z=.4,v.add(I.points);let L=new h.BufferGeometry,R=new Float32Array(78),z=new Float32Array(l);for(let e=0;e<l;e++)R[e*3]=Math.sin(e*7.3)*.5*1.8,R[e*3+1]=-2.2+e/l*4.6,R[e*3+2]=.6+Math.cos(e*3.1)*.7,z[e]=e*1.37;L.setAttribute(`position`,new h.BufferAttribute(R,3)),L.setAttribute(`aPhase`,new h.BufferAttribute(z,1));let B=new h.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uOpacity:{value:.8},uPixelRatio:{value:1}},vertexShader:`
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
    `}),V=new h.Points(L,B);V.frustumCulled=!1,v.add(V);let H={uTime:{value:0},uAmount:{value:0}},U=new h.ShaderMaterial({transparent:!0,depthWrite:!1,blending:h.AdditiveBlending,side:h.DoubleSide,uniforms:H,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      ${r(_)}
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        float band = sin((vUv.y + nvtNoise(vec3(vUv.x * 3.0, uTime * 0.14, 2.0)) * 0.24) * 9.0);
        float body = pow(max(0.0, 0.5 + 0.5 * band), 3.0);
        float edge = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.8, vUv.y);
        float horiz = smoothstep(0.0, 0.1, vUv.x) * smoothstep(1.0, 0.9, vUv.x);
        vec3 col = mix(vec3(0.15, 0.85, 0.6), vec3(0.4, 0.5, 1.0), vUv.x);
        gl_FragColor = vec4(col, body * edge * horiz * 0.34 * uAmount);
      }
    `}),W=new h.Mesh(new h.PlaneGeometry(6.4,2.6,1,1),U);W.position.set(0,-.1,-1.9),W.rotation.z=-.14,W.visible=!1,v.add(W);let G=i(h,90,4.4,0x9a77dd);v.add(G.points);let K=0,q=n(),J=0,Y=0,X={r:0,g:0,b:0};return{id:`jellyfish`,scene:v,camera:y,update(t,n,r){K=n;let i=Math.sin(K/3.4*Math.PI*2)*.5+.5,a=.5+.5*Math.sin(K*2.4),o=r.mood.glow*(.9+.35*(.3+(a*.7-.3)*q.to(`lively`,r.intensity===`quiet`?0:1,t))),s=i;b.uTime.value=r.flow,b.uBreath.value=s,b.uGlow.value=o,b.uCanal.value=q.to(`canal`,r.phaseId===`pulse-awakening`?1.25:.8,t),b.uPulse.value=a,X.r=Math.round(r.mood.tintB[0]),X.g=Math.round(r.mood.tintB[1]),X.b=Math.round(r.mood.tintB[2]),b.uMoodA.value.setRGB(X.r/255,X.g/255,X.b/255),k.uTime.value=r.flow,k.uContraction.value=s,k.uGlow.value=o,k.uPulse.value=a,N.uTime.value=r.flow,N.uContraction.value=s,N.uGlow.value=o,N.uPulse.value=a;let c=.14,l=v;l.position.x=Math.sin(K*.16)*c+Math.sin(K*.043)*c*.6,l.position.y=Math.sin(K*.11+1.2)*c*.7,C.position.y=.2+s*.05,C.rotation.z=Math.sin(K*.23)*.09,C.rotation.y=K*.09,I.setDensity(Math.min(1,r.envMul*.72)),I.points.geometry.getAttribute(`aPhase`);let u=I.points.material;u.uniforms.uTime.value=K,B.uniforms.uTime.value=K;let d=G.points.material;d.uniforms.uTime.value=K;let f=q.to(`stars`,+(r.mood.id===`deep-cosmos`||r.mood.id===`aurora-reverie`),t);d.uniforms.uOpacity.value=f,G.points.visible=f>.01,G.setDensity(.6*Math.min(1.4,r.envMul));let p=r.fusion===`aurora-ribbon`&&e[`aurora-ribbon`].scenes.includes(`jellyfish`);W.visible=p&&r.fusionT>.01,H.uTime.value=K,H.uAmount.value=p?r.fusionT:0;let m=r.fusion===`biolum-bloom`?r.fusionT:0;b.uGlow.value=o*(1+m*.8),k.uGlow.value=o*(1+m*.6),N.uGlow.value=o*(1+m*.6),y.position.x+=(J*.3-y.position.x)*Math.min(1,t*2.4),y.position.y+=(Y*.18+.05-y.position.y)*Math.min(1,t*2.4),y.lookAt(0,.1,0)},resize(e,t){y.aspect=Math.max(.4,e/Math.max(1,t)),y.updateProjectionMatrix()},pointer(e,t){J=e,Y=t},click(e,t,n,r){J=e/Math.max(1,n)*2-1,Y=-(t/Math.max(1,r)*2-1),b.uBreath.value=1},dispose(){t(v),I.dispose(),G.dispose(),v.clear()}}}export{h as buildJellyfish3d};