import React, { useRef } from 'react';
import { isCalm } from '../utils/motion';
import { ShaderView } from './ShaderView';

/* Ribbons of light that turn slowly around the sphere, and faster while it thinks. */
const NOISE = 'float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}';
const AURA = `
  float d=length(p); vec3 c=vec3(0.); float al=0.;
  for(int i=0;i<3;i++){ float q=float(i); vec2 u=p/max(d,.001); float a=t*(.22+q*.07)*(i==1?-1.:1.)+q*2.1;
    u=mat2(cos(a),-sin(a),sin(a),cos(a))*u;
    float e=.60+.075*n(u*1.7+q*7.+t*.12)+.05*n(u*3.6-t*.2+q*3.); float w=.012+.05*n(u*2.1+q*11.-t*.1);
    float v=(d-e)/w; float l=exp(-v*v); float g=exp(-abs(d-e)*13.)*.3;
    vec3 k0=i==0?vec3(.28,.62,1.):i==1?vec3(.58,.40,1.):vec3(.30,.92,.96); c+=k0*(l*.62+g)*(.55+.45*k); al+=(l*.5+g*.8); }
  float f=smoothstep(1.,.72,d); o=vec4(c*f,clamp(al*f*(.6+.4*k),0.,1.));`;

/** The face of NEXUS AI: the owner's own glass sphere with the N
 *  (`public/ai/sphere.webp`; change that file to change it everywhere).
 *  It arrives with a spring and then rests. It leans towards the mouse, and a
 *  light goes round it only while an answer is really on its way. */
export const AiOrb: React.FC<{ busy: boolean; size?: number }> = ({ busy, size = 112 }) => {
  const ball = useRef<HTMLSpanElement>(null);
  const lean = (e: React.PointerEvent | null) => {
    const el = ball.current; if (!el || size < 60 || isCalm()) return;
    const r = e && el.getBoundingClientRect();
    const x = r ? (e.clientX - r.left) / r.width - 0.5 : 0, y = r ? (e.clientY - r.top) / r.height - 0.5 : 0;
    el.style.setProperty('--lx', String(x)); el.style.setProperty('--ly', String(y));
  };
  return (
    <span ref={ball} className="ai-orb" data-busy={busy} data-small={size < 60 || undefined} style={{ width: size, height: size }} aria-hidden="true" onPointerMove={lean} onPointerLeave={() => lean(null)}>
      {size > 60 && <ShaderView body={AURA} helpers={NOISE} k={busy ? 1 : 0} className="ai-aura" />}
      <span><img src="/ai/sphere.webp" alt="" draggable={false} width={size} height={size} /><i /><b /></span>
    </span>
  );
};
