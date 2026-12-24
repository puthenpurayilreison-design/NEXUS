import React, { useEffect, useRef, useState } from 'react';
import { isMotionDisabled } from '../utils/motion';

/**
 * What a tool can do, shown instead of told: one small scene for each thing.
 *
 * The scenes play one after the other, once, when the page opens; then all is
 * still. Pointing at one plays it again. A scene at rest shows its last picture,
 * so it makes sense without any movement, too. All movement is in showcase.css.
 */
export interface Shown {
  id: string;
  title: string;
  text: string;
  scene: React.ReactNode;
  run: () => void;
  testId?: string;
}

const TURN_MS = 2300;

export const Showcase: React.FC<{ items: Shown[]; label: string; testId?: string }> = ({ items, label, testId }) => {
  const still = isMotionDisabled();
  const [play, setPlay] = useState<{ at: number; n: number }>({ at: -1, n: 0 });
  const touched = useRef(false);
  const box = useRef<HTMLUListElement>(null);
  useEffect(() => {
    if (still) return undefined;
    let at = -1;
    let timer = 0;
    const next = () => {
      at += 1;
      if (touched.current) return;
      setPlay((p) => ({ at: at < items.length ? at : -1, n: p.n + 1 }));
      if (at < items.length) timer = window.setTimeout(next, TURN_MS);
    };
    // Not before somebody can see it.
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      timer = window.setTimeout(next, 650);
    }, { threshold: 0.4 });
    if (box.current) io.observe(box.current);
    return () => {
      io.disconnect();
      window.clearTimeout(timer);
    };
  }, [items.length, still]);
  const loop = useRef(0);
  useEffect(() => () => window.clearInterval(loop.current), []);
  const again = (i: number) => {
    if (still) return;
    touched.current = true;
    setPlay((p) => ({ at: i, n: p.n + 1 }));
    // Keeps playing while the pointer stays, like a Live Photo under the finger.
    window.clearInterval(loop.current);
    loop.current = window.setInterval(() => setPlay((p) => ({ at: i, n: p.n + 1 })), TURN_MS + 400);
  };
  const leave = (e: React.PointerEvent<HTMLButtonElement>) => {
    window.clearInterval(loop.current);
    e.currentTarget.style.removeProperty('--rx');
    e.currentTarget.style.removeProperty('--ry');
  };
  // The tile leans toward the pointer and a light slides over its glass.
  const tilt = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (still || e.pointerType !== 'mouse') return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width, y = (e.clientY - r.top) / r.height;
    const st = e.currentTarget.style;
    st.setProperty('--rx', `${((0.5 - y) * 7).toFixed(2)}deg`);
    st.setProperty('--ry', `${((x - 0.5) * 9).toFixed(2)}deg`);
    st.setProperty('--mx', `${(x * 100).toFixed(1)}%`);
    st.setProperty('--my', `${(y * 100).toFixed(1)}%`);
  };
  return (
    <ul ref={box} className="sc" aria-label={label} data-testid={testId} style={{ '--sc-n': items.length > 7 ? Math.ceil(items.length / 2) : items.length } as React.CSSProperties}>
      {items.map((x, i) => (
        <li key={x.id} style={{ '--i': i } as React.CSSProperties}>
          <button type="button" className="nx-card sc-tile" data-testid={x.testId} onClick={x.run} onPointerEnter={() => again(i)} onPointerMove={tilt} onPointerLeave={leave} onFocus={(e) => e.currentTarget.matches(':focus-visible') && again(i)}>
            <span className="sc-stage" data-play={play.at === i} key={play.at === i ? play.n : 'rest'} aria-hidden="true">
              {x.scene}
            </span>
            <strong>{x.title}</strong>
            <small>{x.text}</small>
          </button>
        </li>
      ))}
    </ul>
  );
};
