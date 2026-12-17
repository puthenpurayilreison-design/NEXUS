import{G as M,a as S,g as y,b as X,d as Y,m as q}from"./common-rlDQXjyF.js";const J=170;function Q(e,k="high"){const f=k==="low"?.5:k==="medium"?.75:1,r=new e.Scene,v=new e.PerspectiveCamera(46,2.4,.1,80);v.position.set(0,.35,5.4);const b=new e.Vector3(-.7,.42,.58).normalize(),d={uLightDir:{value:b},uCamPos:{value:new e.Vector3(0,.35,5.4)}},p={uTime:{value:0},uStorm:{value:1},uGlow:{value:1},uMoonShadow:{value:new e.Vector3(999,999,999)},uMoonShadowR:{value:.14},...d},N=new e.ShaderMaterial({vertexShader:S,fragmentShader:`
      ${y(f)}
      ${M}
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
    `,uniforms:p}),c=new e.Mesh(new e.SphereGeometry(1,72,48),N);c.position.set(-1.35,-.12,0),r.add(c);const P={uTime:{value:0},uOpacity:{value:1},uGlow:{value:1},uPlanetX:{value:-1.35}},O=new e.ShaderMaterial({transparent:!0,depthWrite:!1,side:e.DoubleSide,uniforms:P,vertexShader:`
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,fragmentShader:`
      ${y(f)}
      varying vec2 vUv;
      varying vec3 vWorldPos;
      uniform float uTime;
      uniform float uOpacity;
      uniform float uGlow;
      uniform float uPlanetX;
      void main() {
        float r = vUv.x; // radius 0..1 across the ring strip
        // radial striations + Cassini division
        float fine = 0.55 + 0.45 * sin(r * 150.0 + nvtFbm(vec3(r * 40.0, uTime * 0.05, 0.0), 3.0) * 3.0);
        float cassini = smoothstep(0.015, 0.0, abs(r - 0.615)) * 0.9;
        float innerGap = smoothstep(0.02, 0.0, abs(r - 0.42)) * 0.6;
        float a = (0.30 + fine * 0.4) * (1.0 - cassini) * (1.0 - innerGap);
        a *= smoothstep(0.0, 0.05, r) * smoothstep(1.0, 0.94, r);
        // planet shadow across the ring (cylindrical projection)
        float shadowA = vWorldPos.x < uPlanetX - 0.95 ? 0.25 : 1.0;
        vec3 col = mix(vec3(0.86, 0.76, 0.6), vec3(0.62, 0.5, 0.38), fine);
        gl_FragColor = vec4(col * uGlow * shadowA, a * uOpacity);
      }
    `}),A=new e.RingGeometry(1.45,2.25,128,1);{const t=A.getAttribute("position"),a=A.getAttribute("uv"),i=1.45,l=2.25;for(let n=0;n<a.count;n++){const o=t.getX(n),s=t.getY(n),F=Math.hypot(o,s);a.setXY(n,(F-i)/(l-i),.5)}a.needsUpdate=!0}const h=new e.Mesh(A,O);h.position.copy(c.position),h.rotation.x=Math.PI/2-.24,h.rotation.y=.14,r.add(h);const x={uTime:{value:0},uGlow:{value:1},uCity:{value:1},...d},V=new e.ShaderMaterial({vertexShader:S,fragmentShader:`
      ${y(f)}
      ${M}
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
    `,uniforms:x}),u=new e.Mesh(new e.SphereGeometry(.42,48,32),V);u.position.set(1.75,.7,-.5),r.add(u);const D=new e.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:.5},...d},vertexShader:S,fragmentShader:`
      ${y(f)}
      ${M}
      uniform float uAmount;
      void main() {
        vec3 n = normalize(vNormal);
        float drift = uTime * 0.02;
        float cl = nvtFbm(vPos * 4.0 + vec3(drift, 0.0, drift * 0.6), 3.0);
        float a = smoothstep(0.48, 0.75, cl) * uAmount;
        gl_FragColor = vec4(0.95, 0.97, 1.0, a);
      }
    `}),G=new e.Mesh(new e.SphereGeometry(.44,40,28),D);G.position.copy(u.position),r.add(G);const L={uTime:{value:0},uGlow:{value:1},...d},j=new e.ShaderMaterial({vertexShader:S,fragmentShader:`
      ${y(f)}
      ${M}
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
    `,uniforms:L}),z=new e.Mesh(new e.SphereGeometry(.3,44,30),j);z.position.set(1.5,-.85,.9),r.add(z);const w=[],W=[{R:.11,orbR:1.9,speed:.22,incl:.16,center:c.position,orbitTilt:.24},{R:.1,orbR:1.15,speed:.34,incl:.22,center:u.position,orbitTilt:-.1},{R:.08,orbR:1.55,speed:.15,incl:.12,center:u.position,orbitTilt:.3}];for(const t of W){const a=new e.ShaderMaterial({uniforms:{uTime:{value:0},uLightDir:d.uLightDir,uCamPos:d.uCamPos,uGlow:{value:1}},vertexShader:S,fragmentShader:`
        ${y(f)}
        ${M}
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
      `}),i=new e.Mesh(new e.SphereGeometry(t.R,28,20),a);r.add(i),w.push({mesh:i,mat:a,r:t.orbR,speed:t.speed,incl:t.incl,center:t.center.clone(),a:t.orbR*7%(Math.PI*2),orbitTilt:t.orbitTilt}),w[w.length-1].center=t.center}const C=X(e,J,7,789985);r.add(C.points);const _=[],$=[];for(const t of W){const a=[];for(let o=0;o<=64;o++){const s=o/64*Math.PI*2;a.push(new e.Vector3(Math.cos(s)*t.orbR,Math.sin(s)*t.orbR*t.incl,Math.sin(s)*t.orbR*.4))}const i=new e.BufferGeometry().setFromPoints(a),l=new e.LineBasicMaterial({color:7246024,transparent:!0,opacity:.16});_.push(l);const n=new e.Line(i,l);n.position.copy(t.center),$.push({line:n,center:t.center}),r.add(n)}let m=0;const g=q(),U=new e.Vector3;let I=!1;return{id:"planets",scene:r,camera:v,update(t,a,i){m=a;const l=i.speedMul;p.uTime.value=m,p.uStorm.value=g.to("storm",i.phaseId==="storm-evolution"?1.35:.85,t)+g.kickNow(t)*.6,p.uGlow.value=i.mood.glow,P.uTime.value=m,P.uGlow.value=i.mood.glow,h.rotation.z=i.flow*.02,x.uTime.value=m,x.uGlow.value=i.mood.glow,x.uCity.value=g.to("city",i.mood.glow>.6?1:.5,t),u.rotation.y=i.flow*.06,G.rotation.y=i.flow*.085,D.uniforms.uAmount.value=.5,D.uniforms.uTime.value=m,L.uTime.value=m,L.uGlow.value=i.mood.glow*g.to("ice",i.phaseId==="ice-glint"?1.35:1,t),z.rotation.y=i.flow*.09;for(let n=0;n<w.length;n++){const o=w[n];o.a+=o.speed*l*t*2.2;const s=Math.cos(o.a)*o.r,F=Math.sin(o.a)*o.r*o.incl,B=Math.sin(o.a)*o.r*.4;o.mesh.position.set(o.center.x+s,o.center.y+F,o.center.z+B),o.mat.uniforms.uTime.value=m,o.mesh.rotation.y=m*.2}if(I=i.fusion==="moon-transit",I){const n=w[0],o=i.fusionT,s=Math.sin(o*Math.PI);U.copy(n.mesh.position),n.mesh.position.set(c.position.x-b.x*1.1,c.position.y-b.y*1.1+Math.sin(s*Math.PI)*.2-.1,c.position.z-b.z*1.1),n.mesh.position.lerpVectors(U,n.mesh.position,o*o*(3-2*o)),p.uMoonShadow.value.copy(n.mesh.position),p.uMoonShadowR.value=1e-4+.156*o}else p.uMoonShadowR.value=1e-4;C.setDensity(g.to("stars",i.mood.id==="deep-cosmos"?1:.6,t)),C.points.material.uniforms.uTime.value=m;for(const n of _)n.opacity=.1+.08*Math.sin(m*.7)},resize(t,a){v.aspect=Math.max(.4,t/Math.max(1,a));const i=Math.min(1,Math.max(0,(1.9-v.aspect)/.9)),l=(n,o,s)=>n.position.set(o[0]+(s[0]-o[0])*i,o[1]+(s[1]-o[1])*i,o[2]+(s[2]-o[2])*i);l(c,[-1.35,-.12,0],[-.42,-.1,0]),l(u,[1.75,.7,-.5],[1.28,1.42,-.5]),l(z,[1.5,-.85,.9],[.95,-1.42,.7]),v.position.z=5.4+.9*i,d.uCamPos.value.copy(v.position),h.position.copy(c.position),G.position.copy(u.position),P.uPlanetX.value=c.position.x;for(const n of $)n.line.position.copy(n.center);v.updateProjectionMatrix()},click(t,a,i,l){g.kick()},dispose(){Y(r),C.dispose();for(const t of _)t.dispose();r.clear()}}}export{Q as buildPlanets3d};
