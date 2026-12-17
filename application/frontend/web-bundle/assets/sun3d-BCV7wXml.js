import{G as V,a as q,g as L,s as j,b as T,d as W}from"./common-CKbSdgYl.js";const N=120;function Y(o,P="high"){const D=P==="low"?.5:P==="medium"?.75:1,i=new o.Scene,d=new o.PerspectiveCamera(42,2.4,.1,60);d.position.set(0,0,4.1);const r={uTime:{value:0},uFlow:{value:1},uGranule:{value:1},uSpot:{value:1},uGlow:{value:1},uLightDir:{value:new o.Vector3(.3,.5,.8).normalize()},uCamPos:{value:new o.Vector3(0,0,4.1)}},z=new o.ShaderMaterial({vertexShader:q,fragmentShader:`
      ${L(D)}
      ${V}
      uniform float uFlow;
      uniform float uGranule;
      uniform float uSpot;
      uniform float uGlow;
      void main() {
        vec3 n = normalize(vNormal);
        vec3 v = normalize(uCamPos - vWorldPos);
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        // slowly rotating spherical coordinates
        float rot = uTime * 0.028 * uFlow;
        vec3 sp = vec3(
          vPos.x * cos(rot) - vPos.z * sin(rot),
          vPos.y,
          vPos.x * sin(rot) + vPos.z * cos(rot)
        );
        // convective granulation with domain-warp flow
        vec3 q = sp * 3.4;
        vec3 warp = vec3(nvtFbm(q + uTime * 0.05, 3.0), nvtFbm(q.yzx + 7.7, 3.0), nvtFbm(q.zxy + 3.3, 3.0));
        float gran = nvtFbm(q * 2.6 + warp * 0.9 + vec3(0.0, -uTime * 0.05 * uFlow, 0.0), 4.0);
        float cells = smoothstep(0.32, 0.72, gran);
        // sunspots: low-frequency mask → umbra + penumbra, attached to surface
        float spotMask = smoothstep(0.62, 0.78, nvtFbm(sp * 1.35 + 11.2, 3.0)) * uSpot;
        float umbra = smoothstep(0.74, 0.85, nvtFbm(sp * 2.2 + 11.2, 2.0));
        // limb darkening — physically coherent falloff
        float limb = pow(1.0 - ndv, 1.55);
        float limbDark = 1.0 - limb * 0.82;
        // composite photosphere
        vec3 hot = vec3(1.0, 0.92, 0.72);
        vec3 mid = vec3(1.0, 0.62, 0.22);
        vec3 deep = vec3(0.72, 0.26, 0.07);
        vec3 col = mix(deep, mid, cells);
        col = mix(col, hot, smoothstep(0.55, 0.9, gran) * uGranule);
        col = mix(col, vec3(0.24, 0.09, 0.03), spotMask * 0.85);
        col = mix(col, vec3(0.55, 0.3, 0.1), spotMask * (1.0 - umbra) * 0.5);
        col *= limbDark;
        col *= 0.92 + 0.16 * uGlow;
        gl_FragColor = vec4(col, 1.0);
      }
    `,uniforms:r}),G=new o.Mesh(new o.SphereGeometry(1.08,72,48),z);i.add(G);const U=j(o,128),w=new o.Group,F=[];for(let e=0;e<3;e++){const a=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,uniforms:{uTime:{value:0},uAmount:{value:1},uMap:{value:U},uTint:{value:new o.Color(e===0?"#ffb14e":e===1?"#ff8a34":"#ff7222")},uScale:{value:2.1+e*.85}},vertexShader:`
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,fragmentShader:`
        varying vec2 vUv;
        uniform sampler2D uMap;
        uniform float uTime;
        uniform float uAmount;
        uniform vec3 uTint;
        uniform float uScale;
        void main() {
          float d = length(vUv - 0.5) * 2.0;
          float body = smoothstep(1.0, 0.12, d);
          float pulse = 0.9 + 0.1 * sin(uTime * (0.8 + uScale) + uScale * 3.0);
          vec3 col = uTint * body * pulse * uAmount;
          float a = pow(body, 1.7) * (0.5 - (uScale - 2.1) * 0.12);
          gl_FragColor = vec4(col, a);
        }
      `});F.push(a);const t=new o.Mesh(new o.PlaneGeometry(1,1),a);t.scale.setScalar(2.1+e*.85),w.add(t)}i.add(w);const g={uTime:{value:0},uAmount:{value:1}},B=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,side:o.DoubleSide,uniforms:g,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        // thin curved filament rising from the footpoint (lifecycle fade)
        float t = vUv.y;
        float cx = 0.5 + t * t * 0.22 - 0.11;      // arc drifts sideways with height
        float dx = abs(vUv.x - cx);
        float core = smoothstep(0.075, 0.0, dx);   // narrow hot core
        float halo = smoothstep(0.30, 0.05, dx) * 0.28; // faint wide sheath
        float body = smoothstep(0.02, 0.3, t) * smoothstep(1.0, 0.62, t);
        float wobble = 0.8 + 0.2 * sin(uTime * 1.7 + t * 9.0);
        vec3 col = mix(vec3(1.0, 0.42, 0.14), vec3(1.0, 0.75, 0.4), t);
        gl_FragColor = vec4(col * wobble, (core + halo) * body * 0.75 * uAmount);
      }
    `}),M=[];for(let e=0;e<6;e++){const a=new o.Mesh(new o.PlaneGeometry(.26+e%3*.08,.5),B),t=-2.6+e/6*5.2;M.push({mesh:a,ang:t,phase:e/6,speed:.1+e%4*.03,span:.7+e%3*.2}),i.add(a)}const b={uTime:{value:0},uAmount:{value:1}},I=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,side:o.DoubleSide,uniforms:b,vertexShader:`
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,fragmentShader:`
      varying vec2 vUv;
      uniform float uTime;
      uniform float uAmount;
      void main() {
        // tube fades toward the footpoints (u runs along it, v around it: the
        // fade used to cut a seam into the side instead); packets flow along u
        float edge = smoothstep(0.0, 0.2, vUv.x) * smoothstep(1.0, 0.8, vUv.x);
        float flow = smoothstep(0.0, 0.45, sin((vUv.x * 4.0 - uTime * 0.9) * 3.14159) * 0.5 + 0.5);
        vec3 col = mix(vec3(0.92, 0.62, 0.34), vec3(1.0, 0.82, 0.55), flow);
        float a = edge * (0.2 + flow * 0.38) * uAmount;
        gl_FragColor = vec4(col, a);
      }
    `});for(let e=0;e<4;e++){const a=.6+e/4*Math.PI*1.6,t=[-.5,.34,.02,.58][e],l=[.3,.24,.34,.2][e],m=[];for(let n=0;n<=14;n++){const v=n/14,u=Math.sin(Math.PI*v),c=a+(v-.5)*.62,A=t+(v-.5)*.3,_=1+l*Math.pow(u,.75);m.push(new o.Vector3(Math.cos(c)*Math.cos(A)*_,Math.sin(A)*_,Math.sin(c)*Math.cos(A)*_))}const y=new o.TubeGeometry(new o.CatmullRomCurve3(m),48,.014,6,!1),h=new o.Mesh(y,I);i.add(h)}const x={uTime:{value:0},uAmount:{value:0}},C=new o.BufferGeometry,S=260;{const e=new Float32Array(S*3);for(let a=0;a<S;a++){const t=a/S*Math.PI*2,l=1.75+Math.sin(a*13.7)*.28;e[a*3]=Math.cos(t)*l,e[a*3+1]=Math.sin(t*2+a)*.06,e[a*3+2]=Math.sin(t)*l*.32}C.setAttribute("position",new o.BufferAttribute(e,3))}const k=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,uniforms:x,vertexShader:`
      uniform float uTime;
      uniform float uAmount;
      varying float vA;
      void main() {
        vec3 p = position;
        float a = uTime * 0.14;
        float ca = cos(a);
        float sa = sin(a);
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;
        vA = 0.5 + 0.5 * sin(uTime * 2.0 + position.x * 9.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = 2.2;
      }
    `,fragmentShader:`
      varying float vA;
      uniform float uAmount;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(0.95, 0.8, 0.6, smoothstep(1.0, 0.1, d) * 0.7 * vA * uAmount);
      }
    `}),f=new o.Points(C,k);f.frustumCulled=!1,f.visible=!1,i.add(f);const p=T(o,N,5.5,5349662);i.add(p.points);let s=0;return{id:"sun",scene:i,camera:d,update(e,a,t){s=a;const l=t.mood.glow,m=t.speedMul;r.uTime.value=s,r.uFlow.value=m,r.uGranule.value=t.phaseId==="active-surface"?1.35:1,r.uSpot.value=.5+.5*(t.phaseId==="quiet-photosphere"?.5:1),r.uGlow.value=l;for(const n of F)n.uniforms.uTime.value=s,n.uniforms.uAmount.value=(t.phaseId==="flare-event"?1.5:1)*l;g.uTime.value=s,g.uAmount.value=l*(t.phaseId==="prominence"?1.4:.9);const y=window;y.__NVT_SUN_LAYERS={corona:w,prominences:M.map(n=>n.mesh),sun:i};for(const n of M){const v=(s*n.speed+n.phase)%1,u=Math.sin(v*Math.PI),c=n.ang+Math.sin(s*.05)*.1;n.mesh.position.set(Math.cos(c)*1.28*(.8+.4*u),Math.sin(c)*1.28*(.8+.4*u),.12),n.mesh.rotation.z=c-Math.PI/2,n.mesh.scale.y=.4+u*.9,n.mesh.visible=u>.05}b.uTime.value=s,b.uAmount.value=l*(t.phaseId==="magnetic-activity"?1.3:.75);const h=t.fusion==="orbital-dust";f.visible=h&&t.fusionT>.01,x.uTime.value=s,x.uAmount.value=h?t.fusionT:0,p.setDensity(t.phaseId==="orbital-transition"?1:.5),p.points.material.uniforms.uTime.value=s,G.rotation.y=s*.02*m,Math.round(t.mood.tintB[0]),Math.round(t.mood.tintB[1]),Math.round(t.mood.tintB[2])},resize(e,a){d.aspect=Math.max(.4,e/Math.max(1,a)),d.updateProjectionMatrix()},click(e,a,t,l){r.uGlow.value=1.9},dispose(){W(i),p.dispose(),U.dispose(),i.clear()}}}export{Y as buildSun3d};
