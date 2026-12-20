import{a as e,n as t,o as n,r,s as i,t as a}from"./common-CTXCEHs-.js";var o=170;function s(s,c=`high`){let l=c===`low`?.5:c===`medium`?.75:1,u=new s.Scene,d=new s.PerspectiveCamera(46,2.4,.1,80);d.position.set(0,.35,5.4);let f=new s.Vector3(-.7,.42,.58).normalize(),p={uLightDir:{value:f},uCamPos:{value:new s.Vector3(0,.35,5.4)}},m={uTime:{value:0},uStorm:{value:1},uGlow:{value:1},uMoonShadow:{value:new s.Vector3(999,999,999)},uMoonShadowR:{value:.14},...p},h=new s.ShaderMaterial({vertexShader:n,fragmentShader:`
      ${i(l)}
      ${e}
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
    `,uniforms:m}),g=new s.Mesh(new s.SphereGeometry(1,72,48),h);g.position.set(-1.35,-.12,0),u.add(g);let _={uTime:{value:0},uOpacity:{value:1},uGlow:{value:1},uPlanetX:{value:-1.35}},v=new s.ShaderMaterial({transparent:!0,depthWrite:!1,side:s.DoubleSide,uniforms:_,vertexShader:`
      varying vec2 vUv;
      varying vec3 vWorldPos;
      void main() {
        vUv = uv;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,fragmentShader:`
      ${i(l)}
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
    `}),y=new s.RingGeometry(1.45,2.25,128,1);{let e=y.getAttribute(`position`),t=y.getAttribute(`uv`);for(let n=0;n<t.count;n++){let r=e.getX(n),i=e.getY(n),a=Math.hypot(r,i);t.setXY(n,(a-1.45)/.8,.5)}t.needsUpdate=!0}let b=new s.Mesh(y,v);b.position.copy(g.position),b.rotation.x=Math.PI/2-.24,b.rotation.y=.14,u.add(b);let x={uTime:{value:0},uGlow:{value:1},uCity:{value:1},...p},S=new s.ShaderMaterial({vertexShader:n,fragmentShader:`
      ${i(l)}
      ${e}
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
    `,uniforms:x}),C=new s.Mesh(new s.SphereGeometry(.42,48,32),S);C.position.set(1.75,.7,-.5),u.add(C);let w=new s.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:.5},...p},vertexShader:n,fragmentShader:`
      ${i(l)}
      ${e}
      uniform float uAmount;
      void main() {
        vec3 n = normalize(vNormal);
        float drift = uTime * 0.02;
        float cl = nvtFbm(vPos * 4.0 + vec3(drift, 0.0, drift * 0.6), 3.0);
        float a = smoothstep(0.48, 0.75, cl) * uAmount;
        gl_FragColor = vec4(0.95, 0.97, 1.0, a);
      }
    `}),T=new s.Mesh(new s.SphereGeometry(.44,40,28),w);T.position.copy(C.position),u.add(T);let E={uTime:{value:0},uGlow:{value:1},...p},D=new s.ShaderMaterial({vertexShader:n,fragmentShader:`
      ${i(l)}
      ${e}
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
    `,uniforms:E}),O=new s.Mesh(new s.SphereGeometry(.3,44,30),D);O.position.set(1.5,-.85,.9),u.add(O);let k=[],A=[{R:.11,orbR:1.9,speed:.22,incl:.16,center:g.position,orbitTilt:.24},{R:.1,orbR:1.15,speed:.34,incl:.22,center:C.position,orbitTilt:-.1},{R:.08,orbR:1.55,speed:.15,incl:.12,center:C.position,orbitTilt:.3}];for(let t of A){let r=new s.ShaderMaterial({uniforms:{uTime:{value:0},uLightDir:p.uLightDir,uCamPos:p.uCamPos,uGlow:{value:1}},vertexShader:n,fragmentShader:`
        ${i(l)}
        ${e}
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
      `}),a=new s.Mesh(new s.SphereGeometry(t.R,28,20),r);u.add(a),k.push({mesh:a,mat:r,r:t.orbR,speed:t.speed,incl:t.incl,center:t.center.clone(),a:t.orbR*7%(Math.PI*2),orbitTilt:t.orbitTilt}),k[k.length-1].center=t.center}let j=a(s,o,7,789985);u.add(j.points);let M=[],N=[];for(let e of A){let t=[];for(let n=0;n<=64;n++){let r=n/64*Math.PI*2;t.push(new s.Vector3(Math.cos(r)*e.orbR,Math.sin(r)*e.orbR*e.incl,Math.sin(r)*e.orbR*.4))}let n=new s.BufferGeometry().setFromPoints(t),r=new s.LineBasicMaterial({color:7246024,transparent:!0,opacity:.16});M.push(r);let i=new s.Line(n,r);i.position.copy(e.center),N.push({line:i,center:e.center}),u.add(i)}let P=0,F=r(),I=new s.Vector3;return{id:`planets`,scene:u,camera:d,update(e,t,n){P=t;let r=n.speedMul;m.uTime.value=P,m.uStorm.value=F.to(`storm`,n.phaseId===`storm-evolution`?1.35:.85,e)+F.kickNow(e)*.6,m.uGlow.value=n.mood.glow,_.uTime.value=P,_.uGlow.value=n.mood.glow,b.rotation.z=n.flow*.02,x.uTime.value=P,x.uGlow.value=n.mood.glow,x.uCity.value=F.to(`city`,n.mood.glow>.6?1:.5,e),C.rotation.y=n.flow*.06,T.rotation.y=n.flow*.085,w.uniforms.uAmount.value=.5,w.uniforms.uTime.value=P,E.uTime.value=P,E.uGlow.value=n.mood.glow*F.to(`ice`,n.phaseId===`ice-glint`?1.35:1,e),O.rotation.y=n.flow*.09;for(let t=0;t<k.length;t++){let n=k[t];n.a+=n.speed*r*e*2.2;let i=Math.cos(n.a)*n.r,a=Math.sin(n.a)*n.r*n.incl,o=Math.sin(n.a)*n.r*.4;n.mesh.position.set(n.center.x+i,n.center.y+a,n.center.z+o),n.mat.uniforms.uTime.value=P,n.mesh.rotation.y=P*.2}if(n.fusion===`moon-transit`){let e=k[0],t=n.fusionT,r=Math.sin(t*Math.PI);I.copy(e.mesh.position),e.mesh.position.set(g.position.x-f.x*1.1,g.position.y-f.y*1.1+Math.sin(r*Math.PI)*.2-.1,g.position.z-f.z*1.1),e.mesh.position.lerpVectors(I,e.mesh.position,t*t*(3-2*t)),m.uMoonShadow.value.copy(e.mesh.position),m.uMoonShadowR.value=1e-4+.156*t}else m.uMoonShadowR.value=1e-4;j.setDensity(F.to(`stars`,n.mood.id===`deep-cosmos`?1:.6,e)),j.points.material.uniforms.uTime.value=P;for(let e of M)e.opacity=.1+.08*Math.sin(P*.7)},resize(e,t){d.aspect=Math.max(.4,e/Math.max(1,t));let n=Math.min(1,Math.max(0,(1.9-d.aspect)/.9)),r=(e,t,r)=>e.position.set(t[0]+(r[0]-t[0])*n,t[1]+(r[1]-t[1])*n,t[2]+(r[2]-t[2])*n);r(g,[-1.35,-.12,0],[-.42,-.1,0]),r(C,[1.75,.7,-.5],[1.28,1.42,-.5]),r(O,[1.5,-.85,.9],[.95,-1.42,.7]),d.position.z=5.4+.9*n,p.uCamPos.value.copy(d.position),b.position.copy(g.position),T.position.copy(C.position),_.uPlanetX.value=g.position.x;for(let e of N)e.line.position.copy(e.center);d.updateProjectionMatrix()},click(e,t,n,r){F.kick()},dispose(){t(u),j.dispose();for(let e of M)e.dispose();u.clear()}}}export{s as buildPlanets3d};