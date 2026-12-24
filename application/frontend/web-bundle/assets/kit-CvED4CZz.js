const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./RoomEnvironment-BsvWxIy_.js","./three.core-Cj_N4fgv.js","./BufferGeometryUtils-BYgmw0PE.js","./procedural-animals-DZpjcbqY.js","./three.module-CkO779mc.js","./rolldown-runtime-DUjHZjTj.js","./rig-CGJiHqZm.js","./preload-helper-R788qrqa.js"])))=>i.map(i=>d[i]);
import{o as e}from"./motion-JyDOBpg7.js";import{d as t}from"./laUtils-D6GVaL8y.js";import{t as n}from"./preload-helper-R788qrqa.js";var r=Math.PI*2,i=e=>Math.min(1,Math.max(0,e)),a=(e,t,n)=>e+(t-e)*n,o=(e,t,n)=>{let r=i((n-e)/(t-e));return r*r*(3-2*r)},s=(e,t)=>1-Math.exp(-e*t);function c(e,n,r,i){let a=[],o=!1,s=r===`high`?1:r===`medium`?.6:.32;return{THREE:e,tier:r,renderer:n,gone:()=>o,own(e){return o?e.dispose():a.push(e),e},rnd:t(i),n:e=>Math.max(1,Math.round(e*s)),close(){o=!0;for(let e of a)e.dispose();a.length=0}}}var l=(e,t)=>{let n=Math.sin(e*127.1+t*311.7)*43758.5453;return n-Math.floor(n)};function u(e,t){let n=Math.floor(e),r=Math.floor(t),i=e-n,o=t-r,s=i*i*(3-2*i),c=o*o*(3-2*o);return a(a(l(n,r),l(n+1,r),s),a(l(n,r+1),l(n+1,r+1),s),c)}function d(e,t,n=4){let r=.5,i=0,a=1;for(let o=0;o<n;o+=1)i+=r*u(e*a,t*a),a*=2.03,r*=.5;return i}function f(e=new Date){let t=Date.UTC(e.getFullYear(),0,0),n=(Date.UTC(e.getFullYear(),e.getMonth(),e.getDate())-t)/864e5,a=new Date(e.getFullYear(),0,1).getTimezoneOffset(),s=new Date(e.getFullYear(),6,1).getTimezoneOffset(),c=(Math.max(a,s)-e.getTimezoneOffset())/60,l=a<s,u=e.getHours()+e.getMinutes()/60-c,d=-.4091*Math.cos(r*(n+10)/365.25),f=Math.PI/180*(l?-45:45),p=Math.asin(Math.sin(f)*Math.sin(d)+Math.cos(f)*Math.cos(d)*Math.cos((u-12)*Math.PI/12)),m=p*180/Math.PI,h=1-o(-12,-2,m),g=o(2,14,m),_=29.530588853,v=((e.getTime()/864e5-10962.7597)%_+_)%_;return{sun:Math.sin(p),night:h,day:g,dusk:i(1-h-g),moon:v/_}}var p=`
  varying vec3 vDir;
  void main() {
    vDir = position;
    vec4 p = projectionMatrix * mat4(mat3(modelViewMatrix)) * vec4(position, 1.0);
    gl_Position = p.xyww;
  }`,m=`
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
  }`,h={top:`#070d1f`,low:`#24385e`},g={top:`#2a3a6b`,low:`#f0895a`},_={top:`#3f7fc4`,low:`#c5dcee`};function v(e,t,n={}){let{THREE:r}=e,i=n.hold??f(),o=e=>{let t=new r.Color(0);for(let[a,o,s]of[[i.night,n.night,h],[i.dusk,n.dusk,g],[i.day,n.day,_]]){let n=new r.Color((o??s)[e]);t.r+=n.r*a,t.g+=n.g*a,t.b+=n.b*a}return t},s=o(`top`),c=o(`low`),l=i.sun<-.02,u=new r.Vector3(...n.at??[.35,.32,-1]).normalize(),d=new r.Color(l?`#dfe8ff`:i.day>.5?`#fff3dc`:`#ffb074`),v=e.own(new r.ShaderMaterial({side:r.BackSide,depthWrite:!1,depthTest:!0,vertexShader:p,fragmentShader:m,uniforms:{uTop:{value:s},uLow:{value:c},uDiscDir:{value:u},uDiscColor:{value:d.clone().multiplyScalar(l?1.5:5)},uTime:{value:0},uStars:{value:i.night},uAurora:{value:(n.aurora??0)*i.night},uDisc:{value:n.disc??1},uMoon:{value:i.moon},uIsMoon:{value:+!!l},uHalo:{value:l?1:.9}}})),y=new r.Mesh(e.own(new r.SphereGeometry(1,32,20)),v);y.frustumCulled=!1,y.renderOrder=10,t.add(y);let b=new r.DirectionalLight(l?`#b9ccff`:d,l?2.1:a(2.4,3.4,i.day));b.position.copy(u).multiplyScalar(20),t.add(b,b.target);let x=new r.HemisphereLight(s.clone().lerp(c,.45).multiplyScalar(l?2.6:1.4),c.clone().multiplyScalar(.6),l?2.2:1.7);return t.add(x),n.fog&&(t.fog=new r.Fog(c.clone(),n.fog[0],n.fog[1])),{mesh:y,light:b,fill:x,now:i,update(e){v.uniforms.uTime.value=e.t}}}function y(e,t,n=3){if(e.tier===`low`)return()=>void 0;t.castShadow=!0;let r=t.shadow;r.mapSize.setScalar(1024),r.autoUpdate=!1,r.needsUpdate=!0,r.camera.left=r.camera.bottom=-n,r.camera.right=r.camera.top=n,r.camera.near=1,r.camera.far=50,r.bias=-6e-4,r.normalBias=.02,r.radius=4,e.own({dispose:()=>r.dispose()});let i=0;return e=>{i+=1,(e||i%2==0)&&(r.needsUpdate=!0)}}function b(e,t,n,r,i){let{THREE:a}=e,o=e.tier===`low`?Math.round(r*.6):r,s=e.own(new a.PlaneGeometry(2,2,o,o));s.rotateX(-Math.PI/2);let c=s.attributes.position,l=i?new Float32Array(c.count*3):null,u=new a.Color;for(let e=0;e<c.count;e+=1){let r=c.getX(e),a=c.getZ(e),o=Math.sign(r)*Math.abs(r)**1.9*n*.5,s=Math.sign(a)*Math.abs(a)**1.9*n*.5,d=t(o,s);c.setXYZ(e,o,d,s),l&&i&&(i(o,s,d,u),l[e*3]=u.r,l[e*3+1]=u.g,l[e*3+2]=u.b)}return l&&s.setAttribute(`color`,new a.BufferAttribute(l,3)),s.computeVertexNormals(),s}function x(e,t){let{THREE:n}=e,r=e.n(t.count),i=new Float32Array(r*3),a=new Float32Array(r);for(let t=0;t<r;t+=1)i[t*3]=e.rnd(),i[t*3+1]=e.rnd(),i[t*3+2]=e.rnd(),a[t]=e.rnd();let o=e.own(new n.BufferGeometry);o.setAttribute(`position`,new n.BufferAttribute(i,3)),o.setAttribute(`aK`,new n.BufferAttribute(a,1));let c=e.own(new n.ShaderMaterial({transparent:!0,depthWrite:!1,blending:t.glow?n.AdditiveBlending:n.NormalBlending,uniforms:{uShift:{value:new n.Vector3},uBox:{value:new n.Vector3(...t.box)},uAt:{value:new n.Vector3(...t.center??[0,0,0])},uTime:{value:0},uSize:{value:t.size},uSway:{value:t.sway??.2},uColor:{value:new n.Color(t.color)},uOpacity:{value:t.opacity??.9},uH:{value:300},uGlow:{value:+!!t.glow}},vertexShader:`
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
        }`})),l=new n.Points(o,c);l.frustumCulled=!1;let u={x:0,z:0,gx:0,gz:0},d=c.uniforms.uShift.value,f=new n.Vector2;return{points:l,gust(e,t){u.gx+=e,u.gz+=t},update(n){let r=s(1.6,n.dt);u.x+=((n.inside?n.px*1.1:.15)-u.x)*r,u.gx*=Math.exp(-1.2*n.dt),u.gz*=Math.exp(-1.2*n.dt),d.x+=(u.x+u.gx)*n.dt,d.z+=(u.z+u.gz)*n.dt,d.y-=t.fall*n.dt*n.pace,c.uniforms.uTime.value=n.t,e.renderer.getDrawingBufferSize(f),c.uniforms.uH.value=f.y}}}async function S(e,t,r=1){let{RoomEnvironment:i}=await n(async()=>{let{RoomEnvironment:e}=await import(`./RoomEnvironment-BsvWxIy_.js`);return{RoomEnvironment:e}},__vite__mapDeps([0,1]),import.meta.url);if(e.gone())return;let a=new e.THREE.PMREMGenerator(e.renderer),o=new i;t.environment=e.own(a.fromScene(o,.03)).texture,t.environmentIntensity=r,a.dispose()}async function C(e,t,r=[]){let{THREE:i}=e,{mergeGeometries:a}=await n(async()=>{let{mergeGeometries:e}=await import(`./BufferGeometryUtils-BYgmw0PE.js`);return{mergeGeometries:e}},__vite__mapDeps([2,1]),import.meta.url);if(e.gone())return;t.updateMatrixWorld(!0);let o=t.matrixWorld.clone().invert(),s=new Map,c=e=>{if(r.includes(e))return;let t=e;if(t.isMesh&&!t.isInstancedMesh&&!Array.isArray(t.material)){let e=s.get(t.material)??{g:[],m:[]},n=t.geometry.index?t.geometry.toNonIndexed():t.geometry.clone();for(let e of Object.keys(n.attributes))[`position`,`normal`,`uv`].includes(e)||n.deleteAttribute(e);n.attributes.uv||n.setAttribute(`uv`,new i.BufferAttribute(new Float32Array(n.attributes.position.count*2),2)),e.g.push(n.applyMatrix4(new i.Matrix4().multiplyMatrices(o,t.matrixWorld))),e.m.push(t),s.set(t.material,e)}e.children.forEach(c)};c(t);for(let[n,{g:r,m:o}]of s){let s=o.length>1?a(r):null;if(r.forEach(e=>e.dispose()),!s)continue;let c=new i.Mesh(e.own(s),n);c.castShadow=o.some(e=>e.castShadow),c.receiveShadow=o.some(e=>e.receiveShadow),o.forEach(e=>{e.children.length?e.geometry=new i.BufferGeometry:e.removeFromParent()}),t.add(c)}}function w(e,t=256){let{THREE:n}=e,r=[6,13,27,54],o=[.5,.27,.15,.08],s=r.map(t=>Float32Array.from({length:t*t},()=>e.rnd())),c=(e,n)=>{let i=0;for(let c=0;c<r.length;c+=1){let l=r[c],u=e/t*l,d=n/t*l,f=Math.floor(u),p=Math.floor(d),m=u-f,h=d-p,g=(e,t)=>s[c][(e+l)%l+(t+l)%l*l],_=m*m*(3-2*m),v=h*h*(3-2*h);i+=o[c]*a(a(g(f,p),g(f+1,p),_),a(g(f,p+1),g(f+1,p+1),_),v)}return i},l=new Float32Array(t*t),u=new Uint8Array(t*t*4);for(let e=0,n=0;e<t;e+=1)for(let r=0;r<t;r+=1,n+=1)l[n]=c(r,e);for(let e=0,n=0;e<t;e+=1)for(let r=0;r<t;r+=1,n+=1){let a=l[e*t+(r+1)%t]-l[e*t+(r+t-1)%t],o=l[(e+1)%t*t+r]-l[(e+t-1)%t*t+r];u.set([128-a*1400,128-o*1400,i(l[n])*255,255],n*4)}let d=e.own(new n.DataTexture(u,t,t));return d.wrapS=d.wrapT=n.RepeatWrapping,d.magFilter=n.LinearFilter,d.minFilter=n.LinearMipmapLinearFilter,d.generateMipmaps=!0,d.anisotropy=4,d.needsUpdate=!0,d}function T(e,t,r,i){let{THREE:a}=e,o=i.ground??(()=>0),c=new a.Vector3(i.home?.[0]??0,0,i.home?.[1]??0),l=i.from?new a.Vector3(i.from[0],0,i.from[1]):c.clone(),u=new a.Vector3(0,i.eye??.9,3),d=u.clone(),f=!i.from,p=4,m=0,h=!1,g=0,_={animal:null,ready:n(async()=>{let{createAnimal:e,clearBuildCache:t}=await import(`./procedural-animals-DZpjcbqY.js`);return{createAnimal:e,clearBuildCache:t}},__vite__mapDeps([3,4,5,1,6,7]),import.meta.url).then(({createAnimal:t,clearBuildCache:n})=>{e.own({dispose:n});let a=(n={})=>t(r,{quality:e.tier===`low`?`crowd`:`low`,...i,position:l.clone().setY(o(l.x,l.z)),heading:i.from?Math.atan2(c.x-l.x,c.z-l.z):i.heading??0,...n});return a().catch(()=>a({worker:!1}))}).then(n=>e.gone()?(n.dispose(),null):(e.own(n),_.animal=n,function(e,t){let n=e.render;!n||n.quality.shells<=0||(n.quality={...n.quality,shells:t},n.setCoverings(!0))}(n,e.tier===`high`?11:7),n.lookAt(u),t.add(n.object),i.from&&n.moveTo(c,{speed:i.pace??Object.values(n.gears).sort((e,t)=>e-t)[0]}),i.onReady?.(n),n)),play(e,t){let n=_.animal;n&&(h=!1,m=0,g+=1,n.play(e,t).finally(()=>{--g}))},ask(e){let t=_.animal;t&&(h&&t.play(`stand`),h=!1,m=0,t.motion.input[e]=!0)},update(t){let n=_.animal;if(!n)return;!f&&Math.hypot(n.position.x-c.x,n.position.z-c.z)<.35&&n.speed<.15&&(f=!0,n.move({speed:0,heading:i.heading}));let r=i.eye??.9;if(t.inside)d.set(t.px*2.4,r+t.py*1.1,i.near??3);else if((p-=t.dt)<=0){p=3+e.rnd()*6;let t=(i.heading??0)+(e.rnd()-.5)*1.5;d.set(n.position.x+Math.sin(t)*3,r+(e.rnd()-.4)*1.1,n.position.z+Math.cos(t)*3)}u.lerp(d,s(t.inside?5:1.6,t.dt)),i.sleeps!==!1&&f&&!g&&(m=t.calm&&!t.inside?m+t.dt:0,!h&&m>20?(h=!0,n.play(`sleep`)):h&&!t.calm&&(h=!1,n.play(`stand`))),n.update(Math.min(.1,t.dt*(h?.8:t.pace)))}};return _.ready.catch(()=>void 0),_}export{r as TAU,y as castShadows,i as clamp01,d as fbm,s as follow,e as isCalm,x as makeDrift,b as makeGround,c as makeKit,T as makeResident,v as makeSky,a as mix,u as noise2,w as rippleMap,f as skyNow,o as smooth,S as studioLight,C as weld};