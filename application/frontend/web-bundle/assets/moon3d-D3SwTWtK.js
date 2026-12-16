import{G as C,g as N,b as I,d as D}from"./common-CKbSdgYl.js";function G(o,t){const M=document.createElement("canvas");M.width=t,M.height=t;const e=M.getContext("2d"),f=e.createLinearGradient(0,0,0,t);f.addColorStop(0,"#9aa0ae"),f.addColorStop(1,"#7e8492"),e.fillStyle=f,e.fillRect(0,0,t,t);let h=118826;const a=()=>(h=h*1664525+1013904223>>>0,h/4294967295);for(let l=0;l<240;l++){const r=a()*t,c=a()*t,i=2+a()*16;e.fillStyle=a()>.5?"rgba(180,186,198,0.07)":"rgba(90,96,110,0.08)",e.beginPath(),e.arc(r,c,i,0,Math.PI*2),e.fill()}for(let l=0;l<9;l++){const r=a()*t,c=t*(.12+a()*.76);for(let i=0;i<3+Math.floor(a()*3);i++){const n=r+(a()-.5)*t*.2,m=c+(a()-.5)*t*.14,u=t*(.05+a()*.1);e.fillStyle="rgba(72,78,94,0.30)",e.beginPath(),e.ellipse(n,m,u,u*.7,a()*3,0,Math.PI*2),e.fill()}}const w=document.createElement("canvas");w.width=t,w.height=t;const s=w.getContext("2d");s.fillStyle="#808080",s.fillRect(0,0,t,t);for(let l=0;l<72;l++){const r=a()*t,c=a()*t,i=3+a()*a()*t*.05;for(const n of[-t,0,t])s.fillStyle="rgba(60,60,60,0.75)",s.beginPath(),s.arc(r+n,c,i*.86,0,Math.PI*2),s.fill(),s.strokeStyle="rgba(210,210,210,0.9)",s.lineWidth=Math.max(1.5,i*.2),s.beginPath(),s.arc(r+n,c,i*.96,0,Math.PI*2),s.stroke(),e.strokeStyle="rgba(214,220,232,0.62)",e.lineWidth=Math.max(1.2,i*.16),e.beginPath(),e.arc(r+n,c,i*.94,Math.PI*.8,Math.PI*1.85),e.stroke(),e.fillStyle="rgba(52,58,72,0.5)",e.beginPath(),s?.arc,e.arc(r+n+i*.12,c+i*.14,i*.78,0,Math.PI*2),e.fill(),i>t*.04&&(e.fillStyle="rgba(225,230,240,0.55)",e.beginPath(),e.arc(r+n-i*.06,c-i*.06,i*.16,0,Math.PI*2),e.fill())}for(let l=0;l<640;l++)e.fillStyle=a()>.5?"rgba(200,206,218,0.08)":"rgba(84,90,104,0.09)",e.fillRect(a()*t,a()*t,1.3,1.3);const y=s.getImageData(0,0,t,t).data,g=new Uint8ClampedArray(t*t*4),d=(l,r)=>{const c=(l+t)%t,i=(r+t)%t;return y[(i*t+c)*4]/255},p=2.6;for(let l=0;l<t;l++)for(let r=0;r<t;r++){const c=(d(r+1,l)-d(r-1,l))*p,i=(d(r,l+1)-d(r,l-1))*p,n=Math.hypot(c,i,1),m=(l*t+r)*4;g[m]=Math.round((-c/n*.5+.5)*255),g[m+1]=Math.round((-i/n*.5+.5)*255),g[m+2]=Math.round(1/n*255),g[m+3]=255}const v=document.createElement("canvas");v.width=t,v.height=t,v.getContext("2d").putImageData(new ImageData(g,t,t),0,0);const b=new o.CanvasTexture(M);b.colorSpace=o.NoColorSpace;const x=new o.CanvasTexture(v);return{albedo:b,normal:x}}function B(o,t="high"){const M=t==="low"?.5:t==="medium"?.75:1,e=new o.Scene,f=new o.PerspectiveCamera(42,2.4,.1,60);f.position.set(0,0,3.9);const h=G(o,512),a={uTime:{value:0},uLightDir:{value:new o.Vector3(.55,.3,.78).normalize()},uCamPos:{value:new o.Vector3(0,0,3.9)},uEarthshine:{value:0},uAlbedo:{value:h.albedo},uNormalMap:{value:h.normal},uGlow:{value:1},uMoodTint:{value:new o.Color("#0a0f18")},uEclipse:{value:0}},w=new o.ShaderMaterial({vertexShader:`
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
      ${N(M)}
      ${C}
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
    `,uniforms:a}),s=new o.Mesh(new o.SphereGeometry(1.18,96,64),w);e.add(s);const y=new o.ShaderMaterial({transparent:!0,depthWrite:!1,side:o.BackSide,blending:o.AdditiveBlending,uniforms:{uAmount:{value:.5}},vertexShader:`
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
    `}),g=new o.Mesh(new o.SphereGeometry(1.24,48,32),y);e.add(g);const d=130,p=new o.BufferGeometry,v=new Float32Array(d*3),b=new Float32Array(d);for(let n=0;n<d;n++){const m=n/d*Math.PI*2,u=1.55+n%7*.09;v[n*3]=Math.cos(m)*u,v[n*3+1]=Math.sin(m*2+n*1.7)*.16,v[n*3+2]=Math.sin(m)*u*.24,b[n]=n*.83}p.setAttribute("position",new o.BufferAttribute(v,3)),p.setAttribute("aPhase",new o.BufferAttribute(b,1));const x=new o.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:1},uPixelRatio:{value:1}},vertexShader:`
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
    `}),l=new o.Points(p,x);l.frustumCulled=!1,e.add(l);const r=I(o,150,5,721077);e.add(r.points);let c=0,i=new o.Vector3(.55,.3,.78).normalize();return{id:"moon",scene:e,camera:f,update(n,m,u){c=m,a.uTime.value=c,window.__NVT_MOON_U=a,s.rotation.y=c*.032*u.speedMul;const P=.1*Math.sin(c*.05)*(u.phaseId==="terminator-drift"?1.6:.7),A=i.clone().applyAxisAngle(new o.Vector3(0,1,0),P);a.uLightDir.value.copy(A),a.uEarthshine.value=u.phaseId==="earthshine"?1:.3,a.uGlow.value=u.mood.glow,V(a.uMoodTint.value,u.mood.tintB),y.uniforms.uAmount.value=.42*u.mood.glow,x.uniforms.uTime.value=c,x.uniforms.uAmount.value=Math.min(1.4,u.envMul);const _=u.phaseId==="dust-passage"?1:.5;p.setDrawRange(0,Math.floor(d*Math.min(1,_*Math.min(1.2,u.envMul))));const S=u.fusion==="eclipse";a.uEclipse.value=S?Math.min(1,u.fusionT):0,y.uniforms.uAmount.value=(S?.9:.42)*u.mood.glow,r.setDensity(u.phaseId==="starfield-deepen"?1:.45),r.points.material.uniforms.uTime.value=c},resize(n,m){f.aspect=Math.max(.4,n/Math.max(1,m)),f.updateProjectionMatrix()},click(n,m,u,P){a.uEarthshine.value=.8},dispose(){h.albedo.dispose(),h.normal.dispose(),D(e),r.dispose(),e.clear()}}}function V(o,t){o.setRGB(t[0]/255,t[1]/255,t[2]/255)}export{B as buildMoon3d};
