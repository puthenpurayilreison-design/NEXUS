import{G as _,g as I,b as D,d as G,m as k}from"./common-rlDQXjyF.js";function V(a,t){const M=document.createElement("canvas");M.width=t,M.height=t;const o=M.getContext("2d"),h=o.createLinearGradient(0,0,0,t);h.addColorStop(0,"#9aa0ae"),h.addColorStop(1,"#7e8492"),o.fillStyle=h,o.fillRect(0,0,t,t);let g=118826;const n=()=>(g=g*1664525+1013904223>>>0,g/4294967295);for(let r=0;r<240;r++){const i=n()*t,c=n()*t,e=2+n()*16;o.fillStyle=n()>.5?"rgba(180,186,198,0.07)":"rgba(90,96,110,0.08)",o.beginPath(),o.arc(i,c,e,0,Math.PI*2),o.fill()}for(let r=0;r<9;r++){const i=n()*t,c=t*(.12+n()*.76);for(let e=0;e<3+Math.floor(n()*3);e++){const m=i+(n()-.5)*t*.2,l=c+(n()-.5)*t*.14,d=t*(.05+n()*.1);o.fillStyle="rgba(72,78,94,0.30)",o.beginPath(),o.ellipse(m,l,d,d*.7,n()*3,0,Math.PI*2),o.fill()}}const y=document.createElement("canvas");y.width=t,y.height=t;const u=y.getContext("2d");u.fillStyle="#808080",u.fillRect(0,0,t,t);for(let r=0;r<72;r++){const i=n()*t,c=n()*t,e=3+n()*n()*t*.05;for(const m of[-t,0,t])u.fillStyle="rgba(60,60,60,0.75)",u.beginPath(),u.arc(i+m,c,e*.86,0,Math.PI*2),u.fill(),u.strokeStyle="rgba(210,210,210,0.9)",u.lineWidth=Math.max(1.5,e*.2),u.beginPath(),u.arc(i+m,c,e*.96,0,Math.PI*2),u.stroke(),o.strokeStyle="rgba(214,220,232,0.62)",o.lineWidth=Math.max(1.2,e*.16),o.beginPath(),o.arc(i+m,c,e*.94,Math.PI*.8,Math.PI*1.85),o.stroke(),o.fillStyle="rgba(52,58,72,0.5)",o.beginPath(),u?.arc,o.arc(i+m+e*.12,c+e*.14,e*.78,0,Math.PI*2),o.fill(),e>t*.04&&(o.fillStyle="rgba(225,230,240,0.55)",o.beginPath(),o.arc(i+m-e*.06,c-e*.06,e*.16,0,Math.PI*2),o.fill())}for(let r=0;r<640;r++)o.fillStyle=n()>.5?"rgba(200,206,218,0.08)":"rgba(84,90,104,0.09)",o.fillRect(n()*t,n()*t,1.3,1.3);const b=u.getImageData(0,0,t,t).data,p=new Uint8ClampedArray(t*t*4),v=(r,i)=>{const c=(r+t)%t,e=(i+t)%t;return b[(e*t+c)*4]/255},w=2.6;for(let r=0;r<t;r++)for(let i=0;i<t;i++){const c=(v(i+1,r)-v(i-1,r))*w,e=(v(i,r+1)-v(i,r-1))*w,m=Math.hypot(c,e,1),l=(r*t+i)*4;p[l]=Math.round((-c/m*.5+.5)*255),p[l+1]=Math.round((-e/m*.5+.5)*255),p[l+2]=Math.round(1/m*255),p[l+3]=255}const f=document.createElement("canvas");f.width=t,f.height=t,f.getContext("2d").putImageData(new ImageData(p,t,t),0,0);const x=new a.CanvasTexture(M);x.colorSpace=a.NoColorSpace;const P=new a.CanvasTexture(f);return{albedo:x,normal:P}}function L(a,t="high"){const M=t==="low"?.5:t==="medium"?.75:1,o=new a.Scene,h=new a.PerspectiveCamera(42,2.4,.1,60);h.position.set(0,0,3.9);const g=V(a,512),n={uTime:{value:0},uLightDir:{value:new a.Vector3(.55,.3,.78).normalize()},uCamPos:{value:new a.Vector3(0,0,3.9)},uEarthshine:{value:0},uAlbedo:{value:g.albedo},uNormalMap:{value:g.normal},uGlow:{value:1},uMoodTint:{value:new a.Color("#0a0f18")},uEclipse:{value:0}},y=new a.ShaderMaterial({vertexShader:`
      varying vec3 vNormal;
      varying vec3 vWorldPos;
      varying vec2 vUv;
      varying vec3 vTangentView;
      void main() {
        vUv = uv;
        vNormal = normalize(normalMatrix * normal);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,fragmentShader:`
      ${I(M)}
      ${_}
      uniform sampler2D uAlbedo;
      uniform sampler2D uNormalMap;
      uniform float uEarthshine;
      uniform float uGlow;
      uniform vec3 uMoodTint;
      uniform float uEclipse;
      varying vec2 vUv;
      void main() {
        vec3 baseN = normalize(vNormal);
        // perturb with the derived normal map (tangent-ish space approximation)
        vec3 texN = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
        vec3 n = normalize(baseN + vec3(texN.x, texN.y, 0.0) * 0.42);
        vec3 v = normalize(uCamPos - vWorldPos);
        vec3 l = normalize(uLightDir);
        float ndl = dot(n, l);
        // dynamic terminator with a soft lunar-style falloff
        float day = smoothstep(-0.14, 0.24, ndl);
        float relief = clamp(dot(n, l) * 0.5 + 0.5, 0.0, 1.0);
        vec3 albedo = texture2D(uAlbedo, vUv).rgb;
        vec3 sun = vec3(1.0, 0.97, 0.9);
        vec3 col = albedo * sun * day * (0.52 + relief * 0.68);
        // earthshine — faint cool fill on the night side
        col += albedo * vec3(0.36, 0.5, 0.75) * uEarthshine * (1.0 - day) * 0.5;
        // mood tint cooperation
        col = mix(col, uMoodTint, 0.08);
        // limb darkening toward the silhouette
        float ndv = clamp(dot(n, v), 0.0, 1.0);
        col *= 0.72 + 0.28 * pow(ndv, 0.5);
        // eclipse umbra sweeps across the face: dim + copper shift (fusion)
        if (uEclipse > 0.001) {
          float du = length(vUv - vec2(0.5 + (uEclipse - 0.5) * 0.7, 0.5)) * 3.1;
          float umbra = smoothstep(0.95, 0.30, du) * uEclipse;
          col *= 1.0 - umbra * 0.86;
          col += vec3(0.30, 0.10, 0.04) * umbra * 0.55;
        }
        // mood glow modulates without flattening the subject (§23.5)
        gl_FragColor = vec4(col * (0.82 + 0.3 * uGlow), 1.0);
      }
    `,uniforms:n}),u=new a.Mesh(new a.SphereGeometry(1.18,96,64),y);o.add(u);const b=new a.ShaderMaterial({transparent:!0,depthWrite:!1,side:a.BackSide,blending:a.AdditiveBlending,uniforms:{uAmount:{value:.5}},vertexShader:`
      varying vec3 vNormal;
      varying vec3 vView;
      void main() {
        vNormal = normalize(normalMatrix * normal);
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vView = -mv.xyz;
        gl_Position = projectionMatrix * mv;
      }
    `,fragmentShader:`
      varying vec3 vNormal;
      varying vec3 vView;
      uniform float uAmount;
      void main() {
        float fres = pow(1.0 - abs(dot(normalize(vNormal), normalize(vView))), 3.2);
        gl_FragColor = vec4(0.55, 0.72, 1.0, fres * 0.5 * uAmount);
      }
    `}),p=new a.Mesh(new a.SphereGeometry(1.24,48,32),b);o.add(p);const v=130,w=new a.BufferGeometry,f=new Float32Array(v*3),x=new Float32Array(v);for(let l=0;l<v;l++){const d=l/v*Math.PI*2,s=1.55+l%7*.09;f[l*3]=Math.cos(d)*s,f[l*3+1]=Math.sin(d*2+l*1.7)*.16,f[l*3+2]=Math.sin(d)*s*.24,x[l]=l*.83}w.setAttribute("position",new a.BufferAttribute(f,3)),w.setAttribute("aPhase",new a.BufferAttribute(x,1));const P=new a.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:1},uPixelRatio:{value:1}},vertexShader:`
      attribute float aPhase;
      varying float vA;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 p = position;
        float a = uTime * (0.1 + fract(aPhase) * 0.08) + aPhase;
        float ca = cos(a * 0.35);
        float sa = sin(a * 0.35);
        p.xz = mat2(ca, -sa, sa, ca) * p.xz;
        vA = 0.4 + 0.6 * sin(uTime * 2.1 + aPhase * 3.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = (1.6 + fract(aPhase * 3.1) * 2.2) * uPixelRatio;
      }
    `,fragmentShader:`
      varying float vA;
      uniform float uAmount;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        gl_FragColor = vec4(0.82, 0.88, 1.0, smoothstep(1.0, 0.15, d) * 0.6 * vA * uAmount);
      }
    `}),r=new a.Points(w,P);r.frustumCulled=!1,o.add(r);const i=D(a,150,5,721077);o.add(i.points);let c=0;const e=k(),m=new a.Vector3(.55,.3,.78).normalize();return{id:"moon",scene:o,camera:h,update(l,d,s){c=d,n.uTime.value=c,window.__NVT_MOON_U=n,u.rotation.y=s.flow*.032;const S=.1*Math.sin(c*.05)*e.to("drift",s.phaseId==="terminator-drift"?1.6:.7,l,.5),C=m.clone().applyAxisAngle(new a.Vector3(0,1,0),S);n.uLightDir.value.copy(C),n.uEarthshine.value=e.to("earth",s.phaseId==="earthshine"?1:.3,l)+e.kickNow(l)*.9,n.uGlow.value=s.mood.glow,U(n.uMoodTint.value,s.mood.tintB),b.uniforms.uAmount.value=.42*s.mood.glow,P.uniforms.uTime.value=c,P.uniforms.uAmount.value=Math.min(1.4,s.envMul);const N=e.to("dust",s.phaseId==="dust-passage"?1:.5,l);w.setDrawRange(0,Math.floor(v*Math.min(1,N*Math.min(1.2,s.envMul))));const A=s.fusion==="eclipse";n.uEclipse.value=A?Math.min(1,s.fusionT):0,b.uniforms.uAmount.value=e.to("air",A?.9:.42,l)*s.mood.glow,i.setDensity(e.to("stars",s.phaseId==="starfield-deepen"?1:.45,l)),i.points.material.uniforms.uTime.value=c},resize(l,d){h.aspect=Math.max(.4,l/Math.max(1,d)),h.updateProjectionMatrix()},click(l,d,s,S){e.kick()},dispose(){g.albedo.dispose(),g.normal.dispose(),G(o),i.dispose(),o.clear()}}}function U(a,t){a.setRGB(t[0]/255,t[1]/255,t[2]/255)}export{L as buildMoon3d};
