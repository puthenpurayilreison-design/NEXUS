const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./RoomEnvironment-BpIK9E-B.js","./three.core-DS1wKJnw.js","./BufferGeometryUtils-DqbKAZ0s.js","./procedural-animals-P2fq9cmq.js","./three.module-DULuJJCQ.js","./rolldown-runtime-DUjHZjTj.js","./rig-CGJiHqZm.js","./preload-helper-Tajvzt7p.js"])))=>i.map(i=>d[i]);
import{d as e}from"./laUtils-D6GVaL8y.js";import{t}from"./preload-helper-Tajvzt7p.js";var n=Math.PI*2,r=e=>Math.min(1,Math.max(0,e)),i=(e,t,n)=>e+(t-e)*n,a=(e,t,n)=>{let i=r((n-e)/(t-e));return i*i*(3-2*i)},o=(e,t)=>1-Math.exp(-e*t);function s(t,n,r,i,a=!1,o=()=>void 0){let s=[],c=!1,l=r===`high`?1:r===`medium`?.6:.32;return{THREE:t,tier:r,renderer:n,still:a,redraw:o,gone:()=>c,own(e){return c?e.dispose():s.push(e),e},rnd:e(i),n:e=>Math.max(1,Math.round(e*l)),close(){c=!0;for(let e of s)e.dispose();s.length=0}}}var c=(e,t)=>{let n=Math.sin(e*127.1+t*311.7)*43758.5453;return n-Math.floor(n)};function l(e,t){let n=Math.floor(e),r=Math.floor(t),a=e-n,o=t-r,s=a*a*(3-2*a),l=o*o*(3-2*o);return i(i(c(n,r),c(n+1,r),s),i(c(n,r+1),c(n+1,r+1),s),l)}function u(e,t,n=4){let r=.5,i=0,a=1;for(let o=0;o<n;o+=1)i+=r*l(e*a,t*a),a*=2.03,r*=.5;return i}function d(e=new Date){let t=Date.UTC(e.getFullYear(),0,0),i=(Date.UTC(e.getFullYear(),e.getMonth(),e.getDate())-t)/864e5,o=new Date(e.getFullYear(),0,1).getTimezoneOffset(),s=new Date(e.getFullYear(),6,1).getTimezoneOffset(),c=(Math.max(o,s)-e.getTimezoneOffset())/60,l=o<s,u=e.getHours()+e.getMinutes()/60-c,d=-.4091*Math.cos(n*(i+10)/365.25),f=Math.PI/180*(l?-45:45),p=Math.asin(Math.sin(f)*Math.sin(d)+Math.cos(f)*Math.cos(d)*Math.cos((u-12)*Math.PI/12)),m=p*180/Math.PI,h=1-a(-12,-2,m),g=a(2,14,m),_=29.530588853,v=((e.getTime()/864e5-10962.7597)%_+_)%_;return{sun:Math.sin(p),night:h,day:g,dusk:r(1-h-g),moon:v/_}}var f=`
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`,p=`
  varying vec3 vDir;
  uniform vec3 uTop, uLow, uDiscDir, uDiscColor;
  uniform float uTime, uStars, uAurora, uDisc, uMoon, uIsMoon, uHalo;
  float h(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float n(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y); }
  float fb(vec2 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * n(p); p = p * 2.03 + 7.1; a *= 0.5; } return s; }
  void main() {
    vec3 d = normalize(vDir);
    float up = clamp(d.y, 0.0, 1.0);
    vec3 col = mix(uLow, uTop, pow(up, 0.55));
    // stars: one per cell of a cube face, twinkling a little
    vec3 a = abs(d);
    vec2 uv = a.x > a.y && a.x > a.z ? d.yz / a.x : a.y > a.z ? d.xz / a.y : d.xy / a.z;
    vec2 g = uv * 46.0; vec2 c = floor(g); float r = h(c + 3.1);
    vec2 o = vec2(h(c + 11.0), h(c + 27.0)) * 0.7 + 0.15;
    float st = smoothstep(0.075 * (0.4 + r), 0.0, length(fract(g) - o)) * step(0.62, r);
    float tw = 0.7 + 0.3 * sin(uTime * (0.8 + r * 2.0) + r * 40.0);
    col += st * tw * uStars * smoothstep(-0.02, 0.35, d.y) * mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.86, 0.7), h(c + 5.0)) * 1.5;
    // aurora: curtains hanging from a wavy line
    vec2 q = d.xz / (max(d.y, 0.0) + 0.28);
    // Only where the curtains can hang: elsewhere they are too faint to be seen.
    if (uAurora > 0.01 && d.y > 0.02 && q.y < 0.35 && q.y > -4.4) {
      float w = fb(vec2(q.x * 1.3 + uTime * 0.02, q.y * 0.5)) * 1.6;
      float off = (q.y + 1.5 + w * 0.8) * 1.5; // not pow(x, 2.0): below zero that is no number on a real card
      float band = exp(-off * off);
      if (band > 0.004) {
      float rays = 0.45 + 0.75 * fb(vec2(q.x * 9.0 + w * 3.0 + uTime * 0.09, uTime * 0.05));
      vec3 au = mix(vec3(0.05, 0.85, 0.45), vec3(0.35, 0.2, 0.9), smoothstep(0.25, 0.8, d.y + w * 0.12));
      col += au * band * rays * uAurora * smoothstep(0.02, 0.22, d.y) * 0.75; }
    }
    // the disc: the sun plain, the moon with its seas and its real phase
    float ang = acos(clamp(dot(d, uDiscDir), -1.0, 1.0));
    float R = 0.052 * uDisc;
    vec3 rt = normalize(cross(uDiscDir, vec3(0.0, 1.0, 0.0))); vec3 ut = cross(rt, uDiscDir);
    vec2 m = vec2(dot(d, rt), dot(d, ut)) / sin(R);
    float inD = smoothstep(1.0, 0.965, length(m));
    vec3 disc = uDiscColor;
    float lit = 1.0;
    if (uIsMoon > 0.5 && inD > 0.0) {
      float z = sqrt(max(0.0, 1.0 - dot(m, m)));
      float ph = uMoon * 6.28318;
      vec3 sd = vec3(sin(ph), 0.0, -cos(ph));
      lit = smoothstep(-0.06, 0.16, dot(vec3(m, z), sd));
      float seas = smoothstep(0.42, 0.66, fb(m * 1.7 + 4.0));
      float pits = fb(m * 7.0 + 1.7);
      disc *= (1.0 - seas * 0.42) * (0.78 + 0.4 * pits) * (0.55 + 0.45 * z);
    }
    col = mix(col, disc * max(lit, 0.035), inD * step(0.0, dot(d, uDiscDir)));
    float share = uIsMoon > 0.5 ? 0.18 + 0.82 * (0.5 - 0.5 * cos(uMoon * 6.28318)) : 1.0;
    col += uDiscColor * uHalo * share * (0.16 * exp(-ang * 9.0) + 0.05 * exp(-ang * 2.6)) * (1.0 - inD);
    gl_FragColor = vec4(col, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`,m={top:`#070d1f`,low:`#24385e`},h={top:`#2a3a6b`,low:`#f0895a`},g={top:`#3f7fc4`,low:`#c5dcee`};function _(e,t,n={}){let{THREE:r}=e,a=n.hold??d(),o=e=>{let t=new r.Color(0);for(let[i,o,s]of[[a.night,n.night,m],[a.dusk,n.dusk,h],[a.day,n.day,g]]){let n=new r.Color((o??s)[e]);t.r+=n.r*i,t.g+=n.g*i,t.b+=n.b*i}return t},s=o(`top`),c=o(`low`),l=a.sun<-.02,u=new r.Vector3(...n.at??[.35,.32,-1]).normalize(),_=new r.Color(l?`#dfe8ff`:a.day>.5?`#fff3dc`:`#ffb074`),v=e.own(new r.ShaderMaterial({side:r.BackSide,depthWrite:!1,depthTest:!0,vertexShader:f,fragmentShader:p,uniforms:{uTop:{value:s},uLow:{value:c},uDiscDir:{value:u},uDiscColor:{value:_.clone().multiplyScalar(l?1.5:5)},uTime:{value:0},uStars:{value:a.night},uAurora:{value:(n.aurora??0)*a.night},uDisc:{value:n.disc??1},uMoon:{value:a.moon},uIsMoon:{value:+!!l},uHalo:{value:l?1:.9}}})),y=new r.Mesh(e.own(new r.SphereGeometry(1,32,20)),v);y.frustumCulled=!1,y.renderOrder=10,t.add(y);let b=new r.DirectionalLight(l?`#b9ccff`:_,l?2.1:i(2.4,3.4,a.day));b.position.copy(u).multiplyScalar(20),t.add(b,b.target);let x=new r.HemisphereLight(s.clone().lerp(c,.45).multiplyScalar(l?2.6:1.4),c.clone().multiplyScalar(.6),l?2.2:1.7);return t.add(x),n.fog&&(t.fog=new r.Fog(c.clone(),n.fog[0],n.fog[1])),{mesh:y,light:b,fill:x,now:a,update(e){v.uniforms.uTime.value=e.t}}}function v(e,t,n=3){if(e.tier===`low`)return()=>void 0;t.castShadow=!0;let r=t.shadow;r.mapSize.setScalar(1024),r.autoUpdate=!1,r.needsUpdate=!0,r.camera.left=r.camera.bottom=-n,r.camera.right=r.camera.top=n,r.camera.near=1,r.camera.far=50,r.bias=-6e-4,r.normalBias=.02,r.radius=4,e.own({dispose:()=>r.dispose()});let i=0;return e=>{i+=1,(e||i%2==0)&&(r.needsUpdate=!0)}}function y(e,t,n,r,i){let{THREE:a}=e,o=e.tier===`low`?Math.round(r*.6):r,s=e.own(new a.PlaneGeometry(2,2,o,o));s.rotateX(-Math.PI/2);let c=s.attributes.position,l=i?new Float32Array(c.count*3):null,u=new a.Color;for(let e=0;e<c.count;e+=1){let r=c.getX(e),a=c.getZ(e),o=Math.sign(r)*Math.abs(r)**1.9*n*.5,s=Math.sign(a)*Math.abs(a)**1.9*n*.5,d=t(o,s);c.setXYZ(e,o,d,s),l&&i&&(i(o,s,d,u),l[e*3]=u.r,l[e*3+1]=u.g,l[e*3+2]=u.b)}return l&&s.setAttribute(`color`,new a.BufferAttribute(l,3)),s.computeVertexNormals(),s}function b(e,t){let{THREE:n}=e,r=e.n(t.count),i=new Float32Array(r*3),a=new Float32Array(r);for(let t=0;t<r;t+=1)i[t*3]=e.rnd(),i[t*3+1]=e.rnd(),i[t*3+2]=e.rnd(),a[t]=e.rnd();let s=e.own(new n.BufferGeometry);s.setAttribute(`position`,new n.BufferAttribute(i,3)),s.setAttribute(`aK`,new n.BufferAttribute(a,1));let c=e.own(new n.ShaderMaterial({transparent:!0,depthWrite:!1,blending:t.glow?n.AdditiveBlending:n.NormalBlending,uniforms:{uShift:{value:new n.Vector3},uBox:{value:new n.Vector3(...t.box)},uAt:{value:new n.Vector3(...t.center??[0,0,0])},uTime:{value:0},uSize:{value:t.size},uSway:{value:t.sway??.2},uColor:{value:new n.Color(t.color)},uOpacity:{value:t.opacity??.9},uH:{value:300},uGlow:{value:+!!t.glow}},vertexShader:`
        attribute float aK; varying float vA;
        uniform vec3 uShift, uBox, uAt; uniform float uTime, uSize, uSway, uH, uGlow;
        void main() {
          vec3 p = fract(position + uShift * (0.75 + aK * 0.5) / uBox);
          float edge = min(min(p.y, 1.0 - p.y) * 8.0, 1.0);
          vec3 w = (p - 0.5) * uBox + uAt;
          w.x += sin(uTime * (0.6 + aK) + aK * 40.0) * uSway;
          w.z += cos(uTime * (0.5 + aK) + aK * 23.0) * uSway;
          vec4 mv = modelViewMatrix * vec4(w, 1.0);
          gl_Position = projectionMatrix * mv;
          gl_PointSize = clamp(uSize * (0.5 + aK) * uH / max(0.1, -mv.z), 1.0, 40.0);
          vA = clamp(edge, 0.0, 1.0) * smoothstep(0.15, 0.7, -mv.z) * mix(1.0, 0.45 + 0.55 * sin(uTime * (1.0 + aK * 2.0) + aK * 60.0), uGlow);
        }`,fragmentShader:`
        varying float vA; uniform vec3 uColor; uniform float uOpacity;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.15, d) * vA * uOpacity;
          if (a < 0.004) discard;
          gl_FragColor = vec4(uColor, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`})),l=new n.Points(s,c);l.frustumCulled=!1;let u={x:0,z:0,gx:0,gz:0},d=c.uniforms.uShift.value,f=new n.Vector2;return{points:l,gust(e,t){u.gx+=e,u.gz+=t},update(n){let r=o(1.6,n.dt);u.x+=((n.inside?n.px*1.1:.15)-u.x)*r,u.gx*=Math.exp(-1.2*n.dt),u.gz*=Math.exp(-1.2*n.dt),d.x+=(u.x+u.gx)*n.dt,d.z+=(u.z+u.gz)*n.dt,d.y-=t.fall*n.dt*n.pace,c.uniforms.uTime.value=n.t,e.renderer.getDrawingBufferSize(f),c.uniforms.uH.value=f.y}}}async function x(e,n,r=1){let{RoomEnvironment:i}=await t(async()=>{let{RoomEnvironment:e}=await import(`./RoomEnvironment-BpIK9E-B.js`);return{RoomEnvironment:e}},__vite__mapDeps([0,1]),import.meta.url);if(e.gone())return;let a=new e.THREE.PMREMGenerator(e.renderer),o=new i;n.environment=e.own(a.fromScene(o,.03)).texture,n.environmentIntensity=r,a.dispose()}async function S(e,n,r=[]){let{THREE:i}=e,{mergeGeometries:a}=await t(async()=>{let{mergeGeometries:e}=await import(`./BufferGeometryUtils-DqbKAZ0s.js`);return{mergeGeometries:e}},__vite__mapDeps([2,1]),import.meta.url);if(e.gone())return;n.updateMatrixWorld(!0);let o=n.matrixWorld.clone().invert(),s=new Map,c=e=>{if(!r.includes(e)){if(e.isMesh&&!e.isInstancedMesh&&!Array.isArray(e.material)){let t=s.get(e.material)??{g:[],m:[]},n=e.geometry.index?e.geometry.toNonIndexed():e.geometry.clone();for(let e of Object.keys(n.attributes))[`position`,`normal`,`uv`].includes(e)||n.deleteAttribute(e);n.attributes.uv||n.setAttribute(`uv`,new i.BufferAttribute(new Float32Array(n.attributes.position.count*2),2)),t.g.push(n.applyMatrix4(new i.Matrix4().multiplyMatrices(o,e.matrixWorld))),t.m.push(e),s.set(e.material,t)}e.children.forEach(c)}};c(n);for(let[t,{g:r,m:o}]of s){let s=o.length>1?a(r):null;if(r.forEach(e=>e.dispose()),!s)continue;let c=new i.Mesh(e.own(s),t);c.castShadow=o.some(e=>e.castShadow),c.receiveShadow=o.some(e=>e.receiveShadow),o.forEach(e=>{e.children.length?e.geometry=new i.BufferGeometry:e.removeFromParent()}),n.add(c)}}function C(e,t=256){let{THREE:n}=e,a=[6,13,27,54],o=[.5,.27,.15,.08],s=a.map(t=>Float32Array.from({length:t*t},()=>e.rnd())),c=(e,n)=>{let r=0;for(let c=0;c<a.length;c+=1){let l=a[c],u=e/t*l,d=n/t*l,f=Math.floor(u),p=Math.floor(d),m=u-f,h=d-p,g=(e,t)=>s[c][(e+l)%l+(t+l)%l*l],_=m*m*(3-2*m),v=h*h*(3-2*h);r+=o[c]*i(i(g(f,p),g(f+1,p),_),i(g(f,p+1),g(f+1,p+1),_),v)}return r},l=new Float32Array(t*t),u=new Uint8Array(t*t*4);for(let e=0,n=0;e<t;e+=1)for(let r=0;r<t;r+=1,n+=1)l[n]=c(r,e);for(let e=0,n=0;e<t;e+=1)for(let i=0;i<t;i+=1,n+=1){let a=l[e*t+(i+1)%t]-l[e*t+(i+t-1)%t],o=l[(e+1)%t*t+i]-l[(e+t-1)%t*t+i];u.set([128-a*1400,128-o*1400,r(l[n])*255,255],n*4)}let d=e.own(new n.DataTexture(u,t,t));return d.wrapS=d.wrapT=n.RepeatWrapping,d.magFilter=n.LinearFilter,d.minFilter=n.LinearMipmapLinearFilter,d.generateMipmaps=!0,d.anisotropy=4,d.needsUpdate=!0,d}function w(e,n,r,i){let{THREE:a}=e,s=i.ground??(()=>0),c=new a.Vector3(i.home?.[0]??0,0,i.home?.[1]??0),l=i.from!==void 0&&!e.still,u=l&&i.from?new a.Vector3(i.from[0],0,i.from[1]):c.clone(),d=new a.Vector3(0,i.eye??.9,3),f=d.clone(),p=!l,m=4,h=0,g=!1,_=0,v={animal:null,ready:t(async()=>{let{createAnimal:e,clearBuildCache:t}=await import(`./procedural-animals-P2fq9cmq.js`);return{createAnimal:e,clearBuildCache:t}},__vite__mapDeps([3,4,5,1,6,7]),import.meta.url).then(({createAnimal:t,clearBuildCache:n})=>{e.own({dispose:n});let a=(n={})=>t(r,{quality:e.tier===`low`?`crowd`:`low`,...i,position:u.clone().setY(s(u.x,u.z)),heading:l?Math.atan2(c.x-u.x,c.z-u.z):i.heading??0,...n});return a().catch(()=>a({worker:!1}))}).then(t=>{if(e.gone())return t.dispose(),null;if(e.own(t),v.animal=t,function(e,t){let n=e.render;!n||n.quality.shells<=0||(n.quality={...n.quality,shells:t},n.setCoverings(!0))}(t,e.tier===`high`?11:7),t.lookAt(d),n.add(t.object),l&&t.moveTo(c,{speed:i.pace??Object.values(t.gears).sort((e,t)=>e-t)[0]}),i.onReady?.(t),e.still)for(let e=0;e<45;e+=1)t.update(1/30);return e.redraw(),t}),play(e,t){let n=v.animal;n&&(g=!1,h=0,_+=1,n.play(e,t).finally(()=>{--_}))},ask(e){let t=v.animal;t&&(g&&t.play(`stand`),g=!1,h=0,t.motion.input[e]=!0)},update(t){let n=v.animal;if(!n)return;!p&&Math.hypot(n.position.x-c.x,n.position.z-c.z)<.35&&n.speed<.15&&(p=!0,n.move({speed:0,heading:i.heading}));let r=i.eye??.9;if(t.inside)f.set(t.px*2.4,r+t.py*1.1,i.near??3);else if((m-=t.dt)<=0){m=3+e.rnd()*6;let t=(i.heading??0)+(e.rnd()-.5)*1.5;f.set(n.position.x+Math.sin(t)*3,r+(e.rnd()-.4)*1.1,n.position.z+Math.cos(t)*3)}d.lerp(f,o(t.inside?5:1.6,t.dt)),i.sleeps!==!1&&p&&!_&&(h=t.calm&&!t.inside?h+t.dt:0,!g&&h>20?(g=!0,n.play(`sleep`)):g&&!t.calm&&(g=!1,n.play(`stand`))),n.update(Math.min(.1,t.dt*(g?.8:t.pace)))}};return v.ready.catch(e=>console.warn(`Living Art: the animal could not come`,r,e)),v}export{n as TAU,v as castShadows,r as clamp01,u as fbm,o as follow,b as makeDrift,y as makeGround,s as makeKit,w as makeResident,_ as makeSky,i as mix,l as noise2,C as rippleMap,d as skyNow,a as smooth,x as studioLight,S as weld};