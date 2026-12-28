import{a as e,n as t,r as n,s as r,t as i}from"./common-CR_padhs.js";function a(a,o=`high`){let s=o===`low`?.5:o===`medium`?.75:1,c=new a.Scene,l=new a.PerspectiveCamera(42,2.4,.1,60);l.position.set(0,0,3.9);let u=function(e,t){let n=document.createElement(`canvas`);n.width=t,n.height=t;let r=n.getContext(`2d`),i=r.createLinearGradient(0,0,0,t);i.addColorStop(0,`#9aa0ae`),i.addColorStop(1,`#7e8492`),r.fillStyle=i,r.fillRect(0,0,t,t);let a=118826,o=()=>(a=a*1664525+0x3c6ef35f>>>0)/0xffffffff;for(let e=0;e<240;e++){let e=o()*t,n=o()*t,i=2+o()*16;r.fillStyle=o()>.5?`rgba(180,186,198,0.07)`:`rgba(90,96,110,0.08)`,r.beginPath(),r.arc(e,n,i,0,Math.PI*2),r.fill()}for(let e=0;e<9;e++){let e=o()*t,n=t*(.12+o()*.76);for(let i=0;i<3+Math.floor(o()*3);i++){let i=e+(o()-.5)*t*.2,a=n+(o()-.5)*t*.14,s=t*(.05+o()*.1);r.fillStyle=`rgba(72,78,94,0.30)`,r.beginPath(),r.ellipse(i,a,s,s*.7,o()*3,0,Math.PI*2),r.fill()}}let s=document.createElement(`canvas`);s.width=t,s.height=t;let c=s.getContext(`2d`);c.fillStyle=`#808080`,c.fillRect(0,0,t,t);for(let e=0;e<72;e++){let e=o()*t,n=o()*t,i=3+o()*o()*t*.05;for(let a of[-512,0,t])c.fillStyle=`rgba(60,60,60,0.75)`,c.beginPath(),c.arc(e+a,n,i*.86,0,Math.PI*2),c.fill(),c.strokeStyle=`rgba(210,210,210,0.9)`,c.lineWidth=Math.max(1.5,i*.2),c.beginPath(),c.arc(e+a,n,i*.96,0,Math.PI*2),c.stroke(),r.strokeStyle=`rgba(214,220,232,0.62)`,r.lineWidth=Math.max(1.2,i*.16),r.beginPath(),r.arc(e+a,n,i*.94,Math.PI*.8,Math.PI*1.85),r.stroke(),r.fillStyle=`rgba(52,58,72,0.5)`,r.beginPath(),c?.arc,r.arc(e+a+i*.12,n+i*.14,i*.78,0,Math.PI*2),r.fill(),i>t*.04&&(r.fillStyle=`rgba(225,230,240,0.55)`,r.beginPath(),r.arc(e+a-i*.06,n-i*.06,i*.16,0,Math.PI*2),r.fill())}for(let e=0;e<640;e++)r.fillStyle=o()>.5?`rgba(200,206,218,0.08)`:`rgba(84,90,104,0.09)`,r.fillRect(o()*t,o()*t,1.3,1.3);let l=c.getImageData(0,0,t,t).data,u=new Uint8ClampedArray(t*t*4),d=(e,n)=>{let r=(e+t)%t,i=(n+t)%t;return l[(i*t+r)*4]/255};for(let e=0;e<t;e++)for(let n=0;n<t;n++){let r=(d(n+1,e)-d(n-1,e))*2.6,i=(d(n,e+1)-d(n,e-1))*2.6,a=Math.hypot(r,i,1),o=(e*t+n)*4;u[o]=Math.round((-r/a*.5+.5)*255),u[o+1]=Math.round((-i/a*.5+.5)*255),u[o+2]=Math.round(1/a*255),u[o+3]=255}let f=document.createElement(`canvas`);f.width=t,f.height=t,f.getContext(`2d`).putImageData(new ImageData(u,t,t),0,0);let p=new e.CanvasTexture(n);return p.colorSpace=e.NoColorSpace,{albedo:p,normal:new e.CanvasTexture(f)}}(a,512),d={uTime:{value:0},uLightDir:{value:new a.Vector3(.55,.3,.78).normalize()},uCamPos:{value:new a.Vector3(0,0,3.9)},uEarthshine:{value:0},uAlbedo:{value:u.albedo},uNormalMap:{value:u.normal},uGlow:{value:1},uMoodTint:{value:new a.Color(`#0a0f18`)},uEclipse:{value:0}},f=new a.ShaderMaterial({vertexShader:`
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
      ${r(s)}
      ${e}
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
    `,uniforms:d}),p=new a.Mesh(new a.SphereGeometry(1.18,96,64),f);c.add(p);let m=new a.ShaderMaterial({transparent:!0,depthWrite:!1,side:a.BackSide,blending:a.AdditiveBlending,uniforms:{uAmount:{value:.5}},vertexShader:`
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
        float fres = pow(max(0.0, 1.0 - abs(dot(normalize(vNormal), normalize(vView)))), 3.2);
        gl_FragColor = vec4(0.55, 0.72, 1.0, fres * 0.5 * uAmount);
      }
    `}),h=new a.Mesh(new a.SphereGeometry(1.24,48,32),m);c.add(h);let g=new a.BufferGeometry,_=new Float32Array(390),v=new Float32Array(130);for(let e=0;e<130;e++){let t=e/130*Math.PI*2,n=1.55+e%7*.09;_[e*3]=Math.cos(t)*n,_[e*3+1]=Math.sin(t*2+e*1.7)*.16,_[e*3+2]=Math.sin(t)*n*.24,v[e]=e*.83}g.setAttribute(`position`,new a.BufferAttribute(_,3)),g.setAttribute(`aPhase`,new a.BufferAttribute(v,1));let y=new a.ShaderMaterial({transparent:!0,depthWrite:!1,uniforms:{uTime:{value:0},uAmount:{value:1},uPixelRatio:{value:1}},vertexShader:`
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
    `}),b=new a.Points(g,y);b.frustumCulled=!1,c.add(b);let x=i(a,150,5,721077);c.add(x.points);let S=0,C=n(),w=new a.Vector3(.55,.3,.78).normalize();return{id:`moon`,scene:c,camera:l,update(e,t,n){S=t,d.uTime.value=S,window.__NVT_MOON_U=d,p.rotation.y=n.flow*.032;let r=.1*Math.sin(S*.05)*C.to(`drift`,n.phaseId===`terminator-drift`?1.6:.7,e,.5),i=w.clone().applyAxisAngle(new a.Vector3(0,1,0),r);d.uLightDir.value.copy(i),d.uEarthshine.value=C.to(`earth`,n.phaseId===`earthshine`?1:.3,e)+C.kickNow(e)*.9,d.uGlow.value=n.mood.glow,function(e,t){e.setRGB(t[0]/255,t[1]/255,t[2]/255)}(d.uMoodTint.value,n.mood.tintB),m.uniforms.uAmount.value=.42*n.mood.glow,y.uniforms.uTime.value=S,y.uniforms.uAmount.value=Math.min(1.4,n.envMul);let o=C.to(`dust`,n.phaseId===`dust-passage`?1:.5,e);g.setDrawRange(0,Math.floor(130*Math.min(1,o*Math.min(1.2,n.envMul))));let s=n.fusion===`eclipse`;d.uEclipse.value=s?Math.min(1,n.fusionT):0,m.uniforms.uAmount.value=C.to(`air`,s?.9:.42,e)*n.mood.glow,x.setDensity(C.to(`stars`,n.phaseId===`starfield-deepen`?1:.45,e)),x.points.material.uniforms.uTime.value=S},resize(e,t){l.aspect=Math.max(.4,e/Math.max(1,t)),l.updateProjectionMatrix()},click(e,t,n,r){C.kick()},dispose(){u.albedo.dispose(),u.normal.dispose(),t(c),x.dispose(),c.clear()}}}export{a as buildMoon3d};