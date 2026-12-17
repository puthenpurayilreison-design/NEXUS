import{G as y,a as M,g,b as N,d as X}from"./common-CKbSdgYl.js";const V=170;function T(e,F="high"){const h=F==="low"?.5:F==="medium"?.75:1,c=new e.Scene,d=new e.PerspectiveCamera(46,2.4,.1,80);d.position.set(0,.35,5.4);const S=new e.Vector3(-.7,.42,.58).normalize(),p={uLightDir:{value:S},uCamPos:{value:new e.Vector3(0,.35,5.4)}},m={uTime:{value:0},uStorm:{value:1},uGlow:{value:1},uMoonShadow:{value:new e.Vector3(999,999,999)},uMoonShadowR:{value:.14},...p},k=new e.ShaderMaterial({vertexShader:M,fragmentShader:`
      ${g(h)}
      ${y}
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
    `,uniforms:m}),u=new e.Mesh(new e.SphereGeometry(1,72,48),k);u.position.set(-1.35,-.12,0),c.add(u);const b={uTime:{value:0},uOpacity:{value:1},uGlow:{value:1},uPlanetX:{value:-1.35}},I=new e.ShaderMaterial({transparent:!0,depthWrite:!1,side:e.DoubleSide,uniforms:b,vertexShader:`
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,fragmentShader:`
      ${g(h)}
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
    `}),C=new e.RingGeometry(1.45,2.25,128,1);{const t=C.getAttribute("position"),r=C.getAttribute("uv"),n=1.45,a=2.25;for(let i=0;i<r.count;i++){const o=t.getX(i),l=t.getY(i),_=Math.hypot(o,l);r.setXY(i,(_-n)/(a-n),.5)}r.needsUpdate=!0}const f=new e.Mesh(C,I);f.position.copy(u.position),f.rotation.x=Math.PI/2-.24,f.rotation.y=.14,c.add(f);const P={uTime:{value:0},uGlow:{value:1},uCity:{value:1},...p},O=new e.ShaderMaterial({vertexShader:M,fragmentShader:`
      ${g(h)}
      ${y}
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
    `,uniforms:P}),v=new e.Mesh(new e.SphereGeometry(.42,48,32),O);v.position.set(1.75,.7,-.5),c.add(v);const A=new e.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:.5},...p},vertexShader:M,fragmentShader:`
      ${g(h)}
      ${y}
      uniform float uAmount;
      void main() {
        vec3 n = normalize(vNormal);
        float drift = uTime * 0.02;
        float cl = nvtFbm(vPos * 4.0 + vec3(drift, 0.0, drift * 0.6), 3.0);
        float a = smoothstep(0.48, 0.75, cl) * uAmount;
        gl_FragColor = vec4(0.95, 0.97, 1.0, a);
      }
    `}),x=new e.Mesh(new e.SphereGeometry(.44,40,28),A);x.position.copy(v.position),c.add(x);const D={uTime:{value:0},uGlow:{value:1},...p},j=new e.ShaderMaterial({vertexShader:M,fragmentShader:`
      ${g(h)}
      ${y}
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
    `,uniforms:D}),G=new e.Mesh(new e.SphereGeometry(.3,44,30),j);G.position.set(1.5,-.85,.9),c.add(G);const w=[],W=[{R:.11,orbR:1.9,speed:.22,incl:.16,center:u.position,orbitTilt:.24},{R:.1,orbR:1.15,speed:.34,incl:.22,center:v.position,orbitTilt:-.1},{R:.08,orbR:1.55,speed:.15,incl:.12,center:v.position,orbitTilt:.3}];for(const t of W){const r=new e.ShaderMaterial({uniforms:{uTime:{value:0},uLightDir:p.uLightDir,uCamPos:p.uCamPos,uGlow:{value:1}},vertexShader:M,fragmentShader:`
        ${g(h)}
        ${y}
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
      `}),n=new e.Mesh(new e.SphereGeometry(t.R,28,20),r);c.add(n),w.push({mesh:n,mat:r,r:t.orbR,speed:t.speed,incl:t.incl,center:t.center.clone(),a:t.orbR*7%(Math.PI*2),orbitTilt:t.orbitTilt}),w[w.length-1].center=t.center}const z=N(e,V,7,789985);c.add(z.points);const L=[],$=[];for(const t of W){const r=[];for(let o=0;o<=64;o++){const l=o/64*Math.PI*2;r.push(new e.Vector3(Math.cos(l)*t.orbR,Math.sin(l)*t.orbR*t.incl,Math.sin(l)*t.orbR*.4))}const n=new e.BufferGeometry().setFromPoints(r),a=new e.LineBasicMaterial({color:7246024,transparent:!0,opacity:.16});L.push(a);const i=new e.Line(n,a);i.position.copy(t.center),$.push({line:i,center:t.center}),c.add(i)}let s=0,U=!1;return{id:"planets",scene:c,camera:d,update(t,r,n){s=r;const a=n.speedMul;m.uTime.value=s,m.uStorm.value=n.phaseId==="storm-evolution"?1.35:.85,m.uGlow.value=n.mood.glow,b.uTime.value=s,b.uGlow.value=n.mood.glow,f.rotation.z=s*.02*a,P.uTime.value=s,P.uGlow.value=n.mood.glow,P.uCity.value=n.mood.glow>.6?1:.5,v.rotation.y=s*.06*a,x.rotation.y=s*.085*a,A.uniforms.uAmount.value=.5,A.uniforms.uTime.value=s,D.uTime.value=s,D.uGlow.value=n.mood.glow*(n.phaseId==="ice-glint"?1.35:1),G.rotation.y=s*.09*a;for(let i=0;i<w.length;i++){const o=w[i];o.a+=o.speed*a*t*2.2;const l=Math.cos(o.a)*o.r,_=Math.sin(o.a)*o.r*o.incl,B=Math.sin(o.a)*o.r*.4;o.mesh.position.set(o.center.x+l,o.center.y+_,o.center.z+B),o.mat.uniforms.uTime.value=s,o.mesh.rotation.y=s*.2}if(U=n.fusion==="moon-transit",U){const i=w[0],o=n.fusionT,l=Math.sin(o*Math.PI);i.mesh.position.set(u.position.x-S.x*1.1,u.position.y-S.y*1.1+Math.sin(l*Math.PI)*.2-.1,u.position.z-S.z*1.1),m.uMoonShadow.value.copy(i.mesh.position),m.uMoonShadowR.value=.13*(.6+o*.6)}else m.uMoonShadowR.value=1e-4;z.setDensity(n.mood.id==="deep-cosmos"?1:.6),z.points.material.uniforms.uTime.value=s;for(const i of L)i.opacity=.1+.08*Math.sin(s*.7)},resize(t,r){d.aspect=Math.max(.4,t/Math.max(1,r));const n=Math.min(1,Math.max(0,(1.9-d.aspect)/.9)),a=(i,o,l)=>i.position.set(o[0]+(l[0]-o[0])*n,o[1]+(l[1]-o[1])*n,o[2]+(l[2]-o[2])*n);a(u,[-1.35,-.12,0],[-.42,-.1,0]),a(v,[1.75,.7,-.5],[1.28,1.42,-.5]),a(G,[1.5,-.85,.9],[.95,-1.42,.7]),d.position.z=5.4+.9*n,p.uCamPos.value.copy(d.position),f.position.copy(u.position),x.position.copy(v.position),b.uPlanetX.value=u.position.x;for(const i of $)i.line.position.copy(i.center);d.updateProjectionMatrix()},click(t,r,n,a){m.uStorm.value=1.6},dispose(){X(c),z.dispose();for(const t of L)t.dispose();c.clear()}}}export{T as buildPlanets3d};
