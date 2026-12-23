// A clock that a test can stop: the page sees it as time. Real until __tm.freeze(), then only __tm.step(ms) moves it, for scripts, timers
// and animations alike. A computer without a graphics card can so look at a film picture by picture. Given to addInitScript.
(() => {
  const W = window, P = Performance.prototype, rNow = P.now, rRaf = W.requestAnimationFrame.bind(W), rCaf = W.cancelAnimationFrame.bind(W), rSet = W.setTimeout.bind(W), rClr = W.clearTimeout.bind(W), rInt = W.setInterval.bind(W), rCli = W.clearInterval.bind(W), rDate = Date.now;
  let frozen = false, v = 0, d0 = 0, id = 1e6;
  const rafs = new Map(), timers = new Map(), seen = new WeakMap();
  const real = () => rNow.call(performance);
  const now = () => (frozen ? v : real());
  P.now = function () { return now(); };
  Date.now = () => (frozen ? d0 + v : rDate());
  W.requestAnimationFrame = (f) => { if (!frozen) return rRaf((t) => (frozen ? (rafs.set((id += 1), f)) : f(t))); rafs.set((id += 1), f); return id; };
  W.cancelAnimationFrame = (i) => { rafs.delete(i); rCaf(i); };
  W.setTimeout = (f, ms = 0, ...a) => { if (!frozen) return rSet(f, ms, ...a); timers.set((id += 1), { at: v + Number(ms || 0), f: () => (typeof f === 'function' ? f(...a) : 0) }); return id; };
  W.clearTimeout = (i) => { timers.delete(i); rClr(i); };
  W.setInterval = (f, ms, ...a) => { if (!frozen) return rInt(f, ms, ...a); const me = (id += 1); const go = () => { f(...a); if (timers.has(me)) timers.set(me, { at: v + Math.max(4, ms), f: go }); }; timers.set(me, { at: v + Math.max(4, ms), f: go }); return me; };
  W.clearInterval = (i) => { timers.delete(i); rCli(i); };
  try { Object.defineProperty(AnimationTimeline.prototype, 'currentTime', { get() { return now(); }, configurable: true }); } catch { /* keep */ }
  const anims = () => {
    for (const a of document.getAnimations()) {
      let s = seen.get(a);
      if (!s) { s = { at: v - (Number(a.currentTime) || 0), rate: a.playbackRate, state: a.playState }; seen.set(a, s); if (a.playState === 'paused') { s.held = true; } }
      if (s.held || a.__held) continue;
      const t = a.effect?.getComputedTiming(); if (!t) continue;
      const c = (v - s.at) * (s.rate || 1);
      try { if (Number.isFinite(t.endTime) && c >= t.endTime) a.finish(); else { a.pause(); a.currentTime = c; } } catch { s.held = true; }
    }
  };
  W.__tm = {
    freeze() { if (frozen) return; v = real(); d0 = rDate() - v; frozen = true; anims(); },
    step(ms) {
      v += ms;
      for (const [k, t] of [...timers].sort((a, b) => a[1].at - b[1].at)) if (t.at <= v && timers.has(k)) { const was = timers.get(k); t.f(); if (timers.get(k) === was) timers.delete(k); }
      anims();
      const l = [...rafs]; rafs.clear(); for (const [, f] of l) f(v);
      anims();
    },
    get now() { return now(); }, real, idle: () => new Promise((ok) => rRaf(() => rRaf(ok))), wait: (ms) => new Promise((ok) => rSet(ok, ms)), counts: () => ({ rafs: rafs.size, timers: timers.size }),
  };
})();
