import{G as q,a as L,g as j,s as T,b as N,d as W,m as O}from"./common-rlDQXjyF.js";const Y=120;function J(e,U="high"){const D=U==="low"?.5:U==="medium"?.75:1,i=new e.Scene,f=new e.PerspectiveCamera(42,2.4,.1,60);f.position.set(0,0,4.1);const m={uTime:{value:0},uFlow:{value:1},uGranule:{value:1},uSpot:{value:1},uGlow:{value:1},uLightDir:{value:new e.Vector3(.3,.5,.8).normalize()},uCamPos:{value:new e.Vector3(0,0,4.1)}},z=new e.ShaderMaterial({vertexShader:L,fragmentShader:`
      ${j(D)}
      ${q}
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
    `,uniforms:m}),G=new e.Mesh(new e.SphereGeometry(1.08,72,48),z);i.add(G);const F=T(e,128),g=new e.Group,k=[];for(let o=0;o<3;o++){const a=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,uniforms:{uTime:{value:0},uAmount:{value:1},uMap:{value:F},uTint:{value:new e.Color(o===0?"#ffb14e":o===1?"#ff8a34":"#ff7222")},uScale:{value:2.1+o*.85}},vertexShader:`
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
      `});k.push(a);const t=new e.Mesh(new e.PlaneGeometry(1,1),a);t.scale.setScalar(2.1+o*.85),g.add(t)}i.add(g);const M={uTime:{value:0},uAmount:{value:1}},B=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide,uniforms:M,vertexShader:`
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
    `}),b=[];for(let o=0;o<6;o++){const a=new e.Mesh(new e.PlaneGeometry(.26+o%3*.08,.5),B),t=-2.6+o/6*5.2;b.push({mesh:a,ang:t,phase:o/6,speed:.1+o%4*.03,span:.7+o%3*.2}),i.add(a)}const x={uTime:{value:0},uAmount:{value:1}},I=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,side:e.DoubleSide,uniforms:x,vertexShader:`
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
    `});for(let o=0;o<4;o++){const a=.6+o/4*Math.PI*1.6,t=[-.5,.34,.02,.58][o],s=[.3,.24,.34,.2][o],h=[];for(let n=0;n<=14;n++){const v=n/14,u=Math.sin(Math.PI*v),c=a+(v-.5)*.62,_=t+(v-.5)*.3,P=1+s*Math.pow(u,.75);h.push(new e.Vector3(Math.cos(c)*Math.cos(_)*P,Math.sin(_)*P,Math.sin(c)*Math.cos(_)*P))}const A=new e.TubeGeometry(new e.CatmullRomCurve3(h),48,.014,6,!1),w=new e.Mesh(A,I);i.add(w)}const S={uTime:{value:0},uAmount:{value:0}},C=new e.BufferGeometry,y=260;{const o=new Float32Array(y*3);for(let a=0;a<y;a++){const t=a/y*Math.PI*2,s=1.75+Math.sin(a*13.7)*.28;o[a*3]=Math.cos(t)*s,o[a*3+1]=Math.sin(t*2+a)*.06,o[a*3+2]=Math.sin(t)*s*.32}C.setAttribute("position",new e.BufferAttribute(o,3))}const V=new e.ShaderMaterial({transparent:!0,depthWrite:!1,blending:e.AdditiveBlending,uniforms:S,vertexShader:`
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
    `}),d=new e.Points(C,V);d.frustumCulled=!1,d.visible=!1,i.add(d);const p=N(e,Y,5.5,5349662);i.add(p.points);let l=0;const r=O();return{id:"sun",scene:i,camera:f,update(o,a,t){l=a;const s=t.mood.glow+r.kickNow(o)*.6;m.uTime.value=t.flow,m.uGranule.value=r.to("gran",t.phaseId==="active-surface"?1.35:1,o),m.uSpot.value=.5+.5*r.to("spot",t.phaseId==="quiet-photosphere"?.5:1,o),m.uGlow.value=s;const h=r.to("flare",t.phaseId==="flare-event"?1.5:1,o);for(const n of k)n.uniforms.uTime.value=l,n.uniforms.uAmount.value=h*s;M.uTime.value=l,M.uAmount.value=s*r.to("prom",t.phaseId==="prominence"?1.4:.9,o);const A=window;A.__NVT_SUN_LAYERS={corona:g,prominences:b.map(n=>n.mesh),sun:i};for(const n of b){const v=(l*n.speed+n.phase)%1,u=Math.sin(v*Math.PI),c=n.ang+Math.sin(l*.05)*.1;n.mesh.position.set(Math.cos(c)*1.28*(.8+.4*u),Math.sin(c)*1.28*(.8+.4*u),.12),n.mesh.rotation.z=c-Math.PI/2,n.mesh.scale.y=.4+u*.9,n.mesh.visible=u>.05}x.uTime.value=l,x.uAmount.value=s*r.to("loops",t.phaseId==="magnetic-activity"?1.3:.75,o);const w=t.fusion==="orbital-dust";d.visible=w&&t.fusionT>.01,S.uTime.value=l,S.uAmount.value=w?t.fusionT:0,p.setDensity(r.to("stars",t.phaseId==="orbital-transition"?1:.5,o)),p.points.material.uniforms.uTime.value=l,G.rotation.y=t.flow*.02,Math.round(t.mood.tintB[0]),Math.round(t.mood.tintB[1]),Math.round(t.mood.tintB[2])},resize(o,a){f.aspect=Math.max(.4,o/Math.max(1,a)),f.updateProjectionMatrix()},click(o,a,t,s){r.kick()},dispose(){W(i),p.dispose(),F.dispose(),i.clear()}}}export{J as buildSun3d};
