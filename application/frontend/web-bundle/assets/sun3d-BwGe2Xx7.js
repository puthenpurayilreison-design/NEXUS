import{a as e,i as t,n,o as r,r as i,s as a,t as o}from"./common-CTXCEHs-.js";var s=120;function c(c,l=`high`){let u=l===`low`?.5:l===`medium`?.75:1,d=new c.Scene,f=new c.PerspectiveCamera(42,2.4,.1,60);f.position.set(0,0,4.1);let p={uTime:{value:0},uFlow:{value:1},uGranule:{value:1},uSpot:{value:1},uGlow:{value:1},uLightDir:{value:new c.Vector3(.3,.5,.8).normalize()},uCamPos:{value:new c.Vector3(0,0,4.1)}},m=new c.ShaderMaterial({vertexShader:r,fragmentShader:`
      ${a(u)}
      ${e}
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
    `,uniforms:p}),h=new c.Mesh(new c.SphereGeometry(1.08,72,48),m);d.add(h);let g=t(c,128),_=new c.Group,v=[];for(let e=0;e<3;e++){let t=new c.ShaderMaterial({transparent:!0,depthWrite:!1,blending:c.AdditiveBlending,uniforms:{uTime:{value:0},uAmount:{value:1},uMap:{value:g},uTint:{value:new c.Color(e===0?`#ffb14e`:e===1?`#ff8a34`:`#ff7222`)},uScale:{value:2.1+e*.85}},vertexShader:`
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
      `});v.push(t);let n=new c.Mesh(new c.PlaneGeometry(1,1),t);n.scale.setScalar(2.1+e*.85),_.add(n)}d.add(_);let y={uTime:{value:0},uAmount:{value:1}},b=new c.ShaderMaterial({transparent:!0,depthWrite:!1,blending:c.AdditiveBlending,side:c.DoubleSide,uniforms:y,vertexShader:`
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
    `}),x=[];for(let e=0;e<6;e++){let t=new c.Mesh(new c.PlaneGeometry(.26+e%3*.08,.5),b),n=-2.6+e/6*5.2;x.push({mesh:t,ang:n,phase:e/6,speed:.1+e%4*.03,span:.7+e%3*.2}),d.add(t)}let S={uTime:{value:0},uAmount:{value:1}},C=new c.ShaderMaterial({transparent:!0,depthWrite:!1,blending:c.AdditiveBlending,side:c.DoubleSide,uniforms:S,vertexShader:`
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
    `}),w=[];for(let e=0;e<4;e++){let t=.6+e/4*Math.PI*1.6,n=[-.5,.34,.02,.58][e],r=[.3,.24,.34,.2][e],i=[];for(let e=0;e<=14;e++){let a=e/14,o=Math.sin(Math.PI*a),s=t+(a-.5)*.62,l=n+(a-.5)*.3,u=1+r*o**.75;i.push(new c.Vector3(Math.cos(s)*Math.cos(l)*u,Math.sin(l)*u,Math.sin(s)*Math.cos(l)*u))}let a=new c.TubeGeometry(new c.CatmullRomCurve3(i),48,.014,6,!1),o=new c.Mesh(a,C);w.push(o),d.add(o)}let T={uTime:{value:0},uAmount:{value:0}},E=new c.BufferGeometry;{let e=new Float32Array(780);for(let t=0;t<260;t++){let n=t/260*Math.PI*2,r=1.75+Math.sin(t*13.7)*.28;e[t*3]=Math.cos(n)*r,e[t*3+1]=Math.sin(n*2+t)*.06,e[t*3+2]=Math.sin(n)*r*.32}E.setAttribute(`position`,new c.BufferAttribute(e,3))}let D=new c.ShaderMaterial({transparent:!0,depthWrite:!1,blending:c.AdditiveBlending,uniforms:T,vertexShader:`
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
    `}),O=new c.Points(E,D);O.frustumCulled=!1,O.visible=!1,d.add(O);let k=o(c,s,5.5,5349662);d.add(k.points);let A=0,j=i();return{id:`sun`,scene:d,camera:f,update(e,t,n){A=t;let r=n.mood.glow+j.kickNow(e)*.6;p.uTime.value=n.flow,p.uGranule.value=j.to(`gran`,n.phaseId===`active-surface`?1.35:1,e),p.uSpot.value=.5+.5*j.to(`spot`,n.phaseId===`quiet-photosphere`?.5:1,e),p.uGlow.value=r;let i=j.to(`flare`,n.phaseId===`flare-event`?1.5:1,e);for(let e of v)e.uniforms.uTime.value=A,e.uniforms.uAmount.value=i*r;y.uTime.value=A,y.uAmount.value=r*j.to(`prom`,n.phaseId===`prominence`?1.4:.9,e);let a=window;a.__NVT_SUN_LAYERS={corona:_,prominences:x.map(e=>e.mesh),sun:d};for(let e of x){let t=(A*e.speed+e.phase)%1,n=Math.sin(t*Math.PI),r=e.ang+Math.sin(A*.05)*.1;e.mesh.position.set(Math.cos(r)*1.28*(.8+.4*n),Math.sin(r)*1.28*(.8+.4*n),.12),e.mesh.rotation.z=r-Math.PI/2,e.mesh.scale.y=.4+n*.9,e.mesh.visible=n>.05}S.uTime.value=A,S.uAmount.value=r*j.to(`loops`,n.phaseId===`magnetic-activity`?1.3:.75,e);let o=n.fusion===`orbital-dust`;O.visible=o&&n.fusionT>.01,T.uTime.value=A,T.uAmount.value=o?n.fusionT:0,k.setDensity(j.to(`stars`,n.phaseId===`orbital-transition`?1:.5,e)),k.points.material.uniforms.uTime.value=A,h.rotation.y=n.flow*.02,Math.round(n.mood.tintB[0]),Math.round(n.mood.tintB[1]),Math.round(n.mood.tintB[2])},resize(e,t){f.aspect=Math.max(.4,e/Math.max(1,t)),f.updateProjectionMatrix()},click(e,t,n,r){j.kick()},dispose(){n(d),k.dispose(),g.dispose(),d.clear()}}}export{c as buildSun3d};