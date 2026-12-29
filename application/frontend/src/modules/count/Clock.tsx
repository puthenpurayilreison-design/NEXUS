/** NX COUNT: the digits. Written straight into the page once a second, without rendering anything again. */
import React, { useLayoutEffect, useRef } from 'react';
import { roll } from '../../components/motionKit';
import { daysSince, everySecond, left, type Count } from './model';

const two = (n: number) => String(n).padStart(2, '0');

/**
 * `big`: days, hours, minutes and seconds, all large. Otherwise the days, with the hours below;
 * on the last day the hours take the place of the days.
 */
export const Clock: React.FC<{ c: Pick<Count, 'target_ms' | 'until_ms' | 'time'>; big?: boolean }> = ({ c, big }) => {
  const box = useRef<HTMLDivElement>(null);
  // Written before it is drawn: it never begins empty.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const at = (k: string) => el.querySelector<HTMLElement>(`[data-k="${k}"]`)!;
    const parts = { d: at('d'), dn: at('dn'), h: at('h'), m: at('m'), s: at('s') };
    const words = at('words');
    return everySecond((now) => {
      const past = now >= c.until_ms;
      const state = past ? 'past' : now >= c.target_ms ? 'now' : 'to';
      let text = '';
      if (state === 'to') {
        const l = left(c.target_ms, now);
        roll(parts.d, String(l.d));
        roll(parts.h, two(l.h));
        roll(parts.m, two(l.m));
        roll(parts.s, two(l.s));
        const name = l.d === 1 ? 'day' : 'days';
        if (parts.dn.textContent !== name) parts.dn.textContent = name;
        if (el.dataset.last !== String(l.d === 0)) el.dataset.last = String(l.d === 0);
      } else if (state === 'now') text = c.time ? 'Now' : 'Today';
      else {
        const d = daysSince(c.target_ms, now);
        text = d === 0 ? 'Earlier today' : d === 1 ? 'Yesterday' : `${d} days ago`;
      }
      if (words.textContent !== text) words.textContent = text;
      if (el.dataset.state !== state) el.dataset.state = state;
    });
  }, [c.target_ms, c.until_ms, c.time]);
  return (
    <div className="nc-clock" data-big={big} ref={box} role="timer" aria-live="off">
      <strong data-k="words" />
      <span data-part="d"><b data-k="d" className="nx-roll" /><small data-k="dn">days</small></span>
      <span data-part="t">
        <span><b data-k="h" className="nx-roll" /><small>hours</small></span><i>:</i>
        <span><b data-k="m" className="nx-roll" /><small>minutes</small></span><i>:</i>
        <span><b data-k="s" className="nx-roll" /><small>seconds</small></span>
      </span>
    </div>
  );
};
