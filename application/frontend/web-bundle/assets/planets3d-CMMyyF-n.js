import{G as g,a as y,g as p,b as B,d as N}from"./common-CKbSdgYl.js";const V=170;function X(o,F="high"){const v=F==="low"?.5:F==="medium"?.75:1,r=new o.Scene,M=new o.PerspectiveCamera(46,2.4,.1,80);M.position.set(0,.35,5.4);const S=new o.Vector3(-.7,.42,.58).normalize(),d={uLightDir:{value:S},uCamPos:{value:new o.Vector3(0,.35,5.4)}},m={uTime:{value:0},uStorm:{value:1},uGlow:{value:1},uMoonShadow:{value:new o.Vector3(999,999,999)},uMoonShadowR:{value:.14},...d},U=new o.ShaderMaterial({vertexShader:y,fragmentShader:`
      ${p(v)}
      ${g}
      uniform float uStorm;
      uniform float uGlow;
      uniform vec3 uMoonShadow;
      uniform float uMoonShadowR;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        float rot = uTime * 0.05;
        vec3 sp = vec3(vPos.x * cos(rot) - vPos.z * sin(rot), vPos.y, vPos.x * sin(rot) + vPos.z * cos(rot));
        float lat = asin(clamp(sp.y, -1.0, 1.0));
        // latitude bands with turbulent edges
        float bandCoord = lat * 7.0;
        float turb = nvtFbm(vec3(sp.x * 2.4, sp.y * 5.5, sp.z * 2.4) + vec3(0.0, uTime * 0.016, 0.0), 3.0);
        float band = sin(bandCoord + turb * 1.4);
        vec3 cA = vec3(0.84, 0.70, 0.50);
        vec3 cB = vec3(0.66, 0.46, 0.30);
        vec3 cC = vec3(0.92, 0.82, 0.66);
        vec3 col = mix(cB, cA, band * 0.5 + 0.5);
        col = mix(col, cC, smoothstep(0.55, 1.0, turb) * 0.4);
        // vortex storm
        float stormDist = distance(normalize(sp.xzy), normalize(vec3(0.62, -0.42, 0.66)));
        float storm = smoothstep(0.5, 0.12, stormDist) * uStorm;
        float swirl = nvtFbm(sp * 6.0 + vec3(uTime * 0.1, 0.0, 0.0), 3.0);
        col = mix(col, vec3(0.86, 0.42, 0.26), storm * (0.55 + swirl * 0.4));
        // lighting + limb
        vec3 l = normalize(uLightDir);
        float ndl = clamp(dot(n, l), 0.0, 1.0);
        float terminator = smoothstep(-0.18, 0.25, dot(n, l));
        col *= 0.16 + terminator * 0.95;
        // moon-transit shadow: darken where the transiting moon projects
        vec3 toShadow = uMoonShadow - vWorldPos;
        vec3 shadowProj = vWorldPos + toShadow * clamp(dot(-l, toShadow) * 0.0 + 1.0, 0.0, 1.0);
        float shadowAxis = distance(sp, vec3(-1.0) * uLightDir * dot(sp, uLightDir));
        float shadowHere = smoothstep(uMoonShadowR * 2.4, 0.0, shadowAxis) * step(-0.05, dot(n, l) + 0.35);
        col *= 1.0 - shadowHere * 0.55 * step(0.5, uMoonShadowR);
        // limb darkening
        col *= 0.74 + 0.26 * pow(ndv, 0.6);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,uniforms:m}),u=new o.Mesh(new o.SphereGeometry(1,72,48),U);u.position.set(-1.35,-.12,0),r.add(u);const P={uTime:{value:0},uOpacity:{value:1},uGlow:{value:1}},k=new o.ShaderMaterial({transparent:!0,depthWrite:!1,side:o.DoubleSide,uniforms:P,vertexShader:`
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,fragmentShader:`
      ${p(v)}
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uGlow;
      void main() {
        float r = vUv.x; // radius 0..1 across the ring strip
        // radial striations + Cassini division
        float fine = 0.55 + 0.45 * sin(r * 150.0 + nvtFbm(vec3(r * 40.0, uTime * 0.05, 0.0), 3.0) * 3.0);
        float cassini = smoothstep(0.015, 0.0, abs(r - 0.615)) * 0.9;
        float innerGap = smoothstep(0.02, 0.0, abs(r - 0.42)) * 0.6;
        float a = (0.30 + fine * 0.4) * (1.0 - cassini) * (1.0 - innerGap);
        a *= smoothstep(0.0, 0.05, r) * smoothstep(1.0, 0.94, r);
        // planet shadow across the ring (cylindrical projection)
        float shadowA = smoothstep(-1.1, -0.35, vWorldPos.x) * 0.0 + (vWorldPos.x < -1.35 - 0.95 ? 0.25 : 1.0);
        vec3 col = mix(vec3(0.86, 0.76, 0.6), vec3(0.62, 0.5, 0.38), fine);
        gl_FragColor = vec4(col * uGlow * shadowA, a * uOpacity);
      }
    `}),G=new o.RingGeometry(1.45,2.25,128,1);{const e=G.getAttribute("position"),s=G.getAttribute("uv"),a=1.45,l=2.25;for(let i=0;i<s.count;i++){const t=e.getX(i),c=e.getY(i),_=Math.hypot(t,c);s.setXY(i,(_-a)/(l-a),.5)}s.needsUpdate=!0}const w=new o.Mesh(G,k);w.position.copy(u.position),w.rotation.x=Math.PI/2-.24,w.rotation.y=.14,r.add(w);const b={uTime:{value:0},uGlow:{value:1},uCity:{value:1},...d},I=new o.ShaderMaterial({vertexShader:y,fragmentShader:`
      ${p(v)}
      ${g}
      uniform float uGlow;
      uniform float uCity;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float relief = nvtFbm(vPos * 3.4, 4.0);
        vec3 l = normalize(uLightDir);
        float ndl = dot(n, l);
        float day = smoothstep(-0.1, 0.3, ndl);
        vec3 land = mix(vec3(0.45, 0.36, 0.26), vec3(0.62, 0.54, 0.4), relief);
        vec3 col = land * day * (0.5 + relief * 0.6);
        // night-side city lights — fbm-clustered warm dots
        float nightMask = smoothstep(0.16, -0.1, ndl);
        float city = smoothstep(0.62, 0.78, nvtFbm(vPos * 6.5 + 4.2, 3.0)) * nightMask * uCity;
        col += vec3(1.0, 0.72, 0.38) * city * 0.85;
        col *= 0.8 + 0.2 * pow(clamp(dot(n, v), 0.0, 1.0), 0.5);
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,uniforms:b}),h=new o.Mesh(new o.SphereGeometry(.42,48,32),I);h.position.set(1.75,.7,-.5),r.add(h);const z=new o.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:.5},...d},vertexShader:y,fragmentShader:`
      ${p(v)}
      ${g}
      uniform float uAmount;
      void main() {
        vec3 n = normalize(vNormal);
        float drift = uTime * 0.02;
        float cl = nvtFbm(vPos * 4.0 + vec3(drift, 0.0, drift * 0.6), 3.0);
        float a = smoothstep(0.48, 0.75, cl) * uAmount;
        gl_FragColor = vec4(0.95, 0.97, 1.0, a);
      }
    `}),C=new o.Mesh(new o.SphereGeometry(.44,40,28),z);C.position.copy(h.position),r.add(C);const A={uTime:{value:0},uGlow:{value:1},...d},O=new o.ShaderMaterial({vertexShader:y,fragmentShader:`
      ${p(v)}
      ${g}
      uniform float uGlow;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float bands = sin(vPos.y * 9.0 + nvtFbm(vPos * 3.0, 3.0) * 2.2);
        vec3 col = mix(vec3(0.72, 0.84, 0.96), vec3(0.5, 0.68, 0.88), bands * 0.5 + 0.5);
        vec3 l = normalize(uLightDir);
        float day = smoothstep(-0.15, 0.3, dot(n, l));
        col *= 0.2 + day * 0.9;
        // icy specular glint
        vec3 h = normalize(l + v);
        float spec = pow(clamp(dot(n, h), 0.0, 1.0), 46.0);
        col += vec3(0.9, 0.95, 1.0) * spec * 1.4;
        gl_FragColor = vec4(col * uGlow, 1.0);
      }
    `,uniforms:A}),D=new o.Mesh(new o.SphereGeometry(.3,44,30),O);D.position.set(1.5,-.85,.9),r.add(D);const f=[],W=[{R:.11,orbR:1.9,speed:.22,incl:.16,center:u.position,orbitTilt:.24},{R:.1,orbR:1.15,speed:.34,incl:.22,center:h.position,orbitTilt:-.1},{R:.08,orbR:1.55,speed:.15,incl:.12,center:h.position,orbitTilt:.3}];for(const e of W){const s=new o.ShaderMaterial({uniforms:{uTime:{value:0},uLightDir:d.uLightDir,uCamPos:d.uCamPos,uGlow:{value:1}},vertexShader:y,fragmentShader:`
        ${p(v)}
        ${g}
        uniform float uGlow;
        void main() {
          vec3 n = normalize(vNormal);
          float relief = nvtFbm(vPos * 5.0, 3.0);
          vec3 l = normalize(uLightDir);
          float day = smoothstep(-0.14, 0.3, dot(n, l));
          vec3 col = mix(vec3(0.4, 0.38, 0.35), vec3(0.62, 0.6, 0.56), relief) * day;
          col *= 0.75 + 0.25 * relief;
          gl_FragColor = vec4(col * uGlow, 1.0);
        }
      `}),a=new o.Mesh(new o.SphereGeometry(e.R,28,20),s);r.add(a),f.push({mesh:a,mat:s,r:e.orbR,speed:e.speed,incl:e.incl,center:e.center.clone(),a:e.orbR*7%(Math.PI*2),orbitTilt:e.orbitTilt}),f[f.length-1].center=e.center}const x=B(o,V,7,789985);r.add(x.points);const L=[];for(const e of W){const s=[];for(let t=0;t<=64;t++){const c=t/64*Math.PI*2;s.push(new o.Vector3(Math.cos(c)*e.orbR,Math.sin(c)*e.orbR*e.incl,Math.sin(c)*e.orbR*.4))}const a=new o.BufferGeometry().setFromPoints(s),l=new o.LineBasicMaterial({color:7246024,transparent:!0,opacity:.16});L.push(l);const i=new o.Line(a,l);i.position.copy(e.center),r.add(i)}let n=0,$=!1;return{id:"planets",scene:r,camera:M,update(e,s,a){n=s;const l=a.speedMul;m.uTime.value=n,m.uStorm.value=a.phaseId==="storm-evolution"?1.35:.85,m.uGlow.value=a.mood.glow,P.uTime.value=n,P.uGlow.value=a.mood.glow,w.rotation.z=n*.02*l,b.uTime.value=n,b.uGlow.value=a.mood.glow,b.uCity.value=a.mood.glow>.6?1:.5,h.rotation.y=n*.06*l,C.rotation.y=n*.085*l,z.uniforms.uAmount.value=.5,z.uniforms.uTime.value=n,A.uTime.value=n,A.uGlow.value=a.mood.glow*(a.phaseId==="ice-glint"?1.35:1),D.rotation.y=n*.09*l;for(let i=0;i<f.length;i++){const t=f[i];t.a+=t.speed*l*e*2.2;const c=Math.cos(t.a)*t.r,_=Math.sin(t.a)*t.r*t.incl,j=Math.sin(t.a)*t.r*.4;t.mesh.position.set(t.center.x+c,t.center.y+_,t.center.z+j),t.mat.uniforms.uTime.value=n,t.mesh.rotation.y=n*.2}if($=a.fusion==="moon-transit",$){const i=f[0],t=a.fusionT,c=Math.sin(t*Math.PI);i.mesh.position.set(u.position.x-S.x*1.1,u.position.y-S.y*1.1+Math.sin(c*Math.PI)*.2-.1,u.position.z-S.z*1.1),m.uMoonShadow.value.copy(i.mesh.position),m.uMoonShadowR.value=.13*(.6+t*.6)}else m.uMoonShadowR.value=1e-4;x.setDensity(a.mood.id==="deep-cosmos"?1:.6),x.points.material.uniforms.uTime.value=n;for(const i of L)i.opacity=.1+.08*Math.sin(n*.7)},resize(e,s){M.aspect=Math.max(.4,e/Math.max(1,s)),M.updateProjectionMatrix()},click(e,s,a,l){m.uStorm.value=1.6},dispose(){N(r),x.dispose();for(const e of L)e.dispose();r.clear()}}}export{X as buildPlanets3d};
