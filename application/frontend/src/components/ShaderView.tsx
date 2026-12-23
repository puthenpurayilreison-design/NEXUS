/** One small fragment shader on a canvas: a light that lives. It rests when unseen or calm, and does not start where the processor would have to draw it. */
import React, { useEffect, useRef } from 'react';
import { tool3dWorks } from '../tool3d/Tool3D';
import { isCalm } from '../utils/motion';
import { Pacer } from '../utils/pace';
import { cardWish } from '../utils/power';

const VERT = '#version 300 es\nvoid main(){vec2 p=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(p,0.,1.);}';

export const ShaderView: React.FC<{ /** gets `vec2 p` (-1..1), `float t`, `float k` and writes `vec4 o`, colours times their alpha */ body: string; helpers?: string; /** followed softly */ k?: number; className?: string }> = ({ body, helpers = '', k = 0, className }) => {
  const canvas = useRef<HTMLCanvasElement>(null);
  const want = useRef(k);
  want.current = k;
  useEffect(() => {
    const el = canvas.current;
    if (!el || !tool3dWorks()) return undefined;
    const gl = el.getContext('webgl2', { alpha: true, antialias: false, powerPreference: cardWish() });
    if (!gl) return undefined;
    const prog = gl.createProgram()!;
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, `#version 300 es\nprecision highp float;out vec4 o;uniform vec2 r;uniform float t,k;${helpers}\nvoid main(){vec2 p=(gl_FragCoord.xy*2.-r)/r.y;${body}}`]] as const) {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('ShaderView', gl.getProgramInfoLog(prog));
      return undefined;
    }
    gl.useProgram(prog);
    const [ur, ut, uk] = ['r', 't', 'k'].map((n) => gl.getUniformLocation(prog, n));
    // It moves slowly: sixty a second are enough, at even steps of this screen.
    const pacer = new Pacer();
    let raf = 0, last = 0, time = Math.random() * 40, soft = want.current, seen = true;
    const io = new IntersectionObserver((e) => (seen = e[e.length - 1].isIntersecting));
    io.observe(el);
    const step = (now: number): void => {
      raf = requestAnimationFrame(step);
      if (!pacer.turn(now, 60) || !seen || document.hidden || (isCalm() && last)) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      soft += (want.current - soft) * (1 - Math.exp(-3 * dt));
      time += dt * (0.55 + soft * 1.5);
      const d = Math.min(1.5, window.devicePixelRatio || 1), w = Math.round(el.clientWidth * d), h = Math.round(el.clientHeight * d);
      if (el.width !== w || el.height !== h) {
        el.width = w;
        el.height = h;
        gl.viewport(0, 0, w, h);
      }
      gl.uniform2f(ur, w, h);
      gl.uniform1f(ut, time);
      gl.uniform1f(uk, soft);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      el.dataset.on = 'true';
    };
    raf = requestAnimationFrame(step);
    const lost = (e: Event): void => {
      e.preventDefault();
      cancelAnimationFrame(raf);
      delete el.dataset.on;
    };
    el.addEventListener('webglcontextlost', lost);
    return () => {
      cancelAnimationFrame(raf);
      io.disconnect();
      el.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [body, helpers]);
  return <canvas ref={canvas} className={`nx-shader ${className ?? ''}`} aria-hidden="true" />;
};
