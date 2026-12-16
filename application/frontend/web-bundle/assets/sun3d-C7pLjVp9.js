import{G as V,a as I,g as k,s as q,b as L,d as j}from"./common-CKbSdgYl.js";const W=120;function O(o,x="high"){const G=x==="low"?.5:x==="medium"?.75:1,i=new o.Scene,u=new o.PerspectiveCamera(42,2.4,.1,60);u.position.set(0,0,4.1);const r={uTime:{value:0},uFlow:{value:1},uGranule:{value:1},uSpot:{value:1},uGlow:{value:1},uLightDir:{value:new o.Vector3(.3,.5,.8).normalize()},uCamPos:{value:new o.Vector3(0,0,4.1)}},U=new o.ShaderMaterial({vertexShader:I,fragmentShader:`
      ${k(G)}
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
    `,uniforms:r}),S=new o.Mesh(new o.SphereGeometry(1.08,72,48),U);i.add(S);const y=q(o,128),f=new o.Group,A=[];for(let e=0;e<3;e++){const t=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,uniforms:{uTime:{value:0},uAmount:{value:1},uMap:{value:y},uTint:{value:new o.Color(e===0?"#ffb14e":e===1?"#ff8a34":"#ff7222")},uScale:{value:2.1+e*.85}},vertexShader:`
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
      `});A.push(t);const a=new o.Mesh(new o.PlaneGeometry(1,1),t);a.scale.setScalar(2.1+e*.85),f.add(a)}i.add(f);const p={uTime:{value:0},uAmount:{value:1}},F=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,side:o.DoubleSide,uniforms:p,vertexShader:`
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
    `}),h=[];for(let e=0;e<6;e++){const t=new o.Mesh(new o.PlaneGeometry(.26+e%3*.08,.5),F),a=-2.6+e/6*5.2;h.push({mesh:t,ang:a,phase:e/6,speed:.1+e%4*.03,span:.7+e%3*.2}),i.add(t)}const w={uTime:{value:0},uAmount:{value:1}},C=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,side:o.DoubleSide,uniforms:w,vertexShader:`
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
        // tube fades toward the footpoints; flowing packets along u
        float edge = smoothstep(0.0, 0.18, vUv.y) * smoothstep(1.0, 0.82, vUv.y);
        float flow = smoothstep(0.0, 0.45, sin((vUv.x * 4.0 - uTime * 0.9) * 3.14159) * 0.5 + 0.5);
        vec3 col = mix(vec3(0.92, 0.62, 0.34), vec3(1.0, 0.82, 0.55), flow);
        float a = edge * (0.2 + flow * 0.38) * uAmount;
        gl_FragColor = vec4(col, a);
      }
    `});for(let e=0;e<4;e++){const t=.6+e/4*Math.PI*1.6,a=new o.CatmullRomCurve3([new o.Vector3(Math.cos(t-.24)*1.06,-.15,Math.sin(t-.24)*1.06),new o.Vector3(Math.cos(t)*1.5,.55,Math.sin(t)*1.5),new o.Vector3(Math.cos(t+.24)*1.06,-.15,Math.sin(t+.24)*1.06)]),l=new o.TubeGeometry(a,24,.016,6,!1),v=new o.Mesh(l,C);i.add(v)}const g={uTime:{value:0},uAmount:{value:0}},_=new o.BufferGeometry,M=260;{const e=new Float32Array(M*3);for(let t=0;t<M;t++){const a=t/M*Math.PI*2,l=1.75+Math.sin(t*13.7)*.28;e[t*3]=Math.cos(a)*l,e[t*3+1]=Math.sin(a*2+t)*.06,e[t*3+2]=Math.sin(a)*l*.32}_.setAttribute("position",new o.BufferAttribute(e,3))}const D=new o.ShaderMaterial({transparent:!0,depthWrite:!1,blending:o.AdditiveBlending,uniforms:g,vertexShader:`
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
    `}),c=new o.Points(_,D);c.frustumCulled=!1,c.visible=!1,i.add(c);const m=L(o,W,5.5,5349662);i.add(m.points);let s=0;return{id:"sun",scene:i,camera:u,update(e,t,a){s=t;const l=a.mood.glow,v=a.speedMul;r.uTime.value=s,r.uFlow.value=v,r.uGranule.value=a.phaseId==="active-surface"?1.35:1,r.uSpot.value=.5+.5*(a.phaseId==="quiet-photosphere"?.5:1),r.uGlow.value=l;for(const n of A)n.uniforms.uTime.value=s,n.uniforms.uAmount.value=(a.phaseId==="flare-event"?1.5:1)*l;p.uTime.value=s,p.uAmount.value=l*(a.phaseId==="prominence"?1.4:.9);const z=window;z.__NVT_SUN_LAYERS={corona:f,prominences:h.map(n=>n.mesh),sun:i};for(const n of h){const B=(s*n.speed+n.phase)%1,d=Math.sin(B*Math.PI),b=n.ang+Math.sin(s*.05)*.1;n.mesh.position.set(Math.cos(b)*1.28*(.8+.4*d),Math.sin(b)*1.28*(.8+.4*d),.12),n.mesh.rotation.z=b-Math.PI/2,n.mesh.scale.y=.4+d*.9,n.mesh.visible=d>.05}w.uTime.value=s,w.uAmount.value=l*(a.phaseId==="magnetic-activity"?1.3:.75);const P=a.fusion==="orbital-dust";c.visible=P&&a.fusionT>.01,g.uTime.value=s,g.uAmount.value=P?a.fusionT:0,m.setDensity(a.phaseId==="orbital-transition"?1:.5),m.points.material.uniforms.uTime.value=s,S.rotation.y=s*.02*v,Math.round(a.mood.tintB[0]),Math.round(a.mood.tintB[1]),Math.round(a.mood.tintB[2])},resize(e,t){u.aspect=Math.max(.4,e/Math.max(1,t)),u.updateProjectionMatrix()},click(e,t,a,l){r.uGlow.value=1.9},dispose(){j(i),m.dispose(),y.dispose(),i.clear()}}}export{O as buildSun3d};
