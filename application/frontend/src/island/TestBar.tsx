import React, { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { X } from 'lucide-react';
import { island } from './index';
import { isMotionDisabled } from '../utils/motion';

/** Made-up messages, to see the island at work. Opened from Settings. */
const picture = (a: string, b: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="96" height="96" fill="url(#g)"/><circle cx="68" cy="28" r="12" fill="#fff" opacity=".85"/><path d="M0 78 32 44 54 68 70 54 96 80V96H0Z" fill="#0b1640" opacity=".55"/></svg>`)}`;
const PICTURES = [picture('#ff9a76', '#c7408c'), picture('#6fd3ff', '#3b5bdb'), picture('#ffd76a', '#ee6c2d')];
const NAMES = ['Tramonto sul molo', 'Live in Ravenna', 'Lezione di fisica 4'];

let n = 0;
const jobs = new Set<number>();
const stopAll = () => { jobs.forEach((t) => window.clearInterval(t)); jobs.clear(); };
function download(): void {
  const k = (n += 1);
  const id = `test:${k}`;
  const title = NAMES[k % 3];
  // Every fourth picture does not exist: the icon stays.
  const image = k % 4 === 0 ? './no-such-picture.png' : PICTURES[k % 3];
  let done = 0;
  const speed = 4 + (k % 5) * 3;
  island.alert({ id: `${id}:start`, kind: 'media.start', title: 'Started', text: title, image, ttl: 1900, priority: 0 });
  const end = () => { window.clearInterval(t); jobs.delete(t); };
  const show = () => island.update({ id, kind: 'media', title, text: `Downloading, ${Math.max(1, Math.ceil((100 - done) / speed / 1.4))} s left`, value: `${(speed * 1.3 + Math.sin(done) * 2).toFixed(1)} MB/s`, progress: done, image, actions: [{ label: 'Stop', danger: true, run: () => { end(); island.end(id, { kind: 'media.end', title: 'Stopped', text: title }); } }] });
  const t = window.setInterval(() => {
    done = Math.min(100, done + speed * 0.7);
    if (done < 100) show();
    else { end(); island.end(id, { kind: 'media.end', title: 'Finished', text: title, tone: 'good', image }); }
  }, 500);
  jobs.add(t);
  show();
}
const timer = () => { const span = 20_000; const until = Date.now() + span; island.update({ id: 'test:timer', kind: 'timer', title: 'Timer', text: 'For the test', until, span, actions: [{ label: 'Stop', danger: true, run: () => island.end('test:timer') }] }); const t = window.setTimeout(() => { jobs.delete(t); island.end('test:timer', { kind: 'timer.end', title: 'Time is up', text: '20 seconds have passed', priority: 2 }); }, span); jobs.add(t); };

const TRY: [string, () => void][] = [
  ['Download', download],
  ['Three downloads', () => { download(); download(); download(); }],
  ['Mail', () => island.alert({ kind: 'mail', title: 'Forum Ravenna', text: 'Your code to sign in is 482913', actions: [{ label: 'Copy the code', run: () => void navigator.clipboard.writeText('482913').catch(() => undefined) }] })],
  ['Timer', timer],
  ['Error', () => island.alert({ kind: 'error', title: 'That did not work', text: 'The site did not answer. Check the connection, then try again.' })],
  ['Urgent', () => island.alert({ kind: 'warning', title: 'The disk is almost full', text: 'Less than 1 GB is free.', priority: 3 })],
  ['1,000 at once', () => { for (let i = 0; i < 1000; i += 1) island.alert({ kind: `test.sort${i}`, title: `Message ${i + 1}`, priority: (i % 2) as 0 | 1 }); }],
  ['Storm', () => { let i = 0; const t = window.setInterval(() => { i += 1; if (i % 9 === 0) download(); island.alert({ kind: ['mail', 'sms', 'note', 'done', 'error', 'warning'][i % 6], title: `Message ${i}`, text: i % 3 ? 'Short' : 'A longer one that needs a second line to be read in full, as it happens.' }); if (i >= 60) { window.clearInterval(t); jobs.delete(t); } }, 50); jobs.add(t); }],
  ['Clear', () => { stopAll(); island.clear(); }],
];

export const TestBar: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const view = useSyncExternalStore(island.subscribe, island.snapshot);
  const [fps, setFps] = useState(0);
  const worst = useRef(0);
  const [slow, setSlow] = useState(0);
  useEffect(() => {
    if (isMotionDisabled()) return undefined;
    let raf = 0;
    let frames = 0;
    let since = performance.now();
    let last = since;
    const tick = (now: number) => {
      frames += 1;
      worst.current = Math.max(worst.current, now - last);
      last = now;
      if (now - since >= 1000) { setFps(Math.round((frames * 1000) / (now - since))); setSlow(Math.round(worst.current)); frames = 0; worst.current = 0; since = now; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);
  useEffect(() => () => { stopAll(); island.clear(); }, []);
  return (
    <div className="is-test nexus-floating-surface" role="toolbar" aria-label="Try the island" data-testid="island-test">
      {TRY.map(([label, run]) => <button key={label} type="button" onClick={run}>{label}</button>)}
      <output data-testid="island-test-state">{view.waiting} waiting, {view.lives.length} going on{fps ? `, ${fps} fps, longest ${slow} ms` : ''}</output>
      <button type="button" aria-label="Close" title="Close" onClick={onClose}><X size={15} /></button>
    </div>
  );
};
