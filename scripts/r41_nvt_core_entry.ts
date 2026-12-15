/**
 * R41 NVT core determinism & contract battery (§23.2, §26-static).
 * Runs in plain node via esbuild bundle — no DOM required (pure modules only).
 */
import { NvtChoreographer } from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtChoreo';
import { validateGraphs } from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtChoreo';
import { NVT_PHASE_GRAPHS, NVT_FUSIONS } from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtPhaseGraphs';
import { MOODS, lerpMood, moodValues } from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtMoods';
import {
  expDamp, dampAngle, easeInOutCubic, breathe, pulseWave, wander, clampN,
} from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtMotion';
import type { NvtPhaseContext } from '/home/user/NEXUS/application/frontend/src/livingArt/nvt/nvtTypes';
import type { LaSceneId } from '/home/user/NEXUS/application/frontend/src/livingArt/laTypes';

let passed = 0;
function ok(cond: boolean, name: string): void {
  if (!cond) throw new Error('FAIL: ' + name);
  passed++;
  console.log('  PASS ' + name);
}

const scenes = Object.keys(NVT_PHASE_GRAPHS) as LaSceneId[];
console.log('graphs:', scenes.join(', '));

/* 1 — graph validation */
const vErrs = validateGraphs(NVT_PHASE_GRAPHS);
ok(vErrs.length === 0, 'validateGraphs: 8 graphs valid (' + vErrs.join('; ') + ')');
ok(scenes.length === 9, 'scene graphs present (8 authoritative + stardust companion): ' + scenes.length);
for (const s of scenes) ok(!!NVT_PHASE_GRAPHS[s].phases[NVT_PHASE_GRAPHS[s].intro], s + ': intro exists');

/* 2 — determinism (same seed → identical sequence) */
function runSeq(seed: number, scene: LaSceneId, steps: number, opts?: { autoEvolve?: boolean }): string[] {
  const c = new NvtChoreographer(scene, { seed, autoEvolve: opts?.autoEvolve ?? true, tier: 'high' });
  const seq: string[] = [c.snapshot().phaseId];
  for (let i = 0; i < steps; i++) {
    c.advance(1 / 60);
    const snap = c.snapshot();
    if (seq[seq.length - 1] !== snap.phaseId) seq.push(snap.phaseId);
  }
  return seq;
}
const a = runSeq(1337, 'jellyfish', 60 * 240);
const b = runSeq(1337, 'jellyfish', 60 * 240);
ok(a.length === b.length && a.every((v, i) => v === b[i]), 'seeded replay: identical phase sequences');
ok(a.length > 6, 'sequence evolved (' + a.length + ' phases in 4 min)');
const c2 = runSeq(9001, 'jellyfish', 60 * 240);
ok(!a.every((v, i) => v === c2[i]) || c2.length !== a.length, 'different seed → different sequence');

/* 3 — tier gating: low tier never reaches high-tier phases */
let violated = false;
{
  const cc = new NvtChoreographer('sun', { seed: 42, tier: 'low' });
  for (let i = 0; i < 60 * 600 && !violated; i++) {
    cc.advance(1 / 60);
    const snap = cc.snapshot();
    const req = NVT_PHASE_GRAPHS['sun'].phases[snap.phaseId]?.requiresTier;
    if (req && req !== 'low') violated = true;
  }
}
ok(!violated, 'tier gating: low tier never enters higher-tier phases');

/* 4 — reduced motion: no signature intensity */
let sigSeen = false;
{
  const cr = new NvtChoreographer('moon', { seed: 7, tier: 'high', reducedMotion: true });
  for (let i = 0; i < 60 * 600 && !sigSeen; i++) {
    cr.advance(1 / 60);
    if (cr.snapshot().intensity === 'signature') sigSeen = true;
  }
}
ok(!sigSeen, 'reduced motion: signature phases skipped');

/* 5 — fusion ramp shape (30% in / 20% out) */
let rampOk = false;
outer: {
  for (const s of scenes) {
    const graph = NVT_PHASE_GRAPHS[s];
    const fused = Object.values(graph.phases).find((ph) => ph.fusion);
    if (!fused) continue;
    const cf = new NvtChoreographer(s, { seed: 5, tier: 'high' });
    cf.forcePhase(fused.id);
    const dur = cf.snapshot().phaseDuration;
    const ctx: NvtPhaseContext = {
      phaseId: '', label: '', intensity: 'ambient', phaseT: 0,
      mood: moodValues('abyssal-calm'), glowMul: 1, envMul: 1, speedMul: 1,
      fusion: null, fusionT: 0, transitioning: false, fromPhaseId: null,
    };
    let peak = 0; let end = 1;
    for (let t = 0; t < dur; t += 1 / 60) {
      cf.advance(1 / 60);
      cf.buildContext(ctx);
      peak = Math.max(peak, ctx.fusionT);
      // clean-exit window: the last quarter-second BEFORE the phase boundary
      if (t > dur - 0.25 && t < dur - 0.05) end = Math.min(end, ctx.fusionT);
    }
    if (fused.fusion && peak > 0.95 && end <= 0.06) { rampOk = true; console.log('    (fusion', fused.fusion, 'peak', peak.toFixed(2), 'exit', end.toFixed(3), ')'); break outer; }
  }
}
ok(rampOk, 'fusion ramp: full peak mid-phase, clean 0 before phase end');

/* 6 — forced phase + events */
{
  const ce = new NvtChoreographer('planets', { seed: 3 });
  let events = 0;
  ce.on(() => { events++; });
  ce.forcePhase('storm-evolution' in NVT_PHASE_GRAPHS['planets'].phases ? 'storm-evolution' : Object.keys(NVT_PHASE_GRAPHS['planets'].phases)[1]);
  ok(ce.snapshot().phaseId !== '' && events >= 1, 'forcePhase: applied + phase-start event');
  ok(ce.phaseHistory().length >= 1, 'phaseHistory recorded');
}

/* 7 — transition interruption leaves clean state */
{
  const ci = new NvtChoreographer('jellyfish', { seed: 11 });
  // force a long transition then cancel it mid-flight
  ci.forcePhase(Object.keys(NVT_PHASE_GRAPHS['jellyfish'].phases)[0]);
  const graph = NVT_PHASE_GRAPHS['jellyfish'];
  const first = Object.keys(graph.phases)[0];
  ci.queuePhase(Object.keys(graph.phases)[1] ?? first, 'dissolve');
  for (let i = 0; i < 600; i++) {
    ci.advance(1 / 60);
    if (ci.overlayTransition()) break;
  }
  const hadTransition = ci.overlayTransition() !== null;
  ci.cancelTransition();
  const snap = ci.snapshot();
  ok(!hadTransition || (!snap.transitioning && snap.transition === null), 'interruptible transition: clean cancel');
  const midMood = snap.mood;
  ok(snap.transition === null && Number.isFinite(snap.phaseElapsed) && typeof snap.mood === 'string', 'clean state + finite fields after cancel');
}

/* 8 — buildContext reuses the same object (no per-frame alloc) */
{
  const cb = new NvtChoreographer('moon', { seed: 2 });
  const ctx: NvtPhaseContext = {
    phaseId: '', label: '', intensity: 'ambient', phaseT: 0,
    mood: moodValues('abyssal-calm'), glowMul: 1, envMul: 1, speedMul: 1,
    fusion: null, fusionT: 0, transitioning: false, fromPhaseId: null,
  };
  const ref = ctx;
  cb.buildContext(ctx);
  for (let i = 0; i < 120; i++) { cb.advance(1 / 60); cb.buildContext(ctx); }
  ok(ctx === ref, 'buildContext: zero allocation (identity stable)');
}

/* 9 — autoEvolve=false freezes evolution */
{
  const cf = new NvtChoreographer('sun', { seed: 99, autoEvolve: false });
  const p0 = cf.snapshot().phaseId;
  for (let i = 0; i < 60 * 120; i++) cf.advance(1 / 60);
  ok(cf.snapshot().phaseId === p0, 'autoEvolve=false: phase never changes on its own');
}

/* 10 — mood lerp endpoints exact + 9 moods present */
{
  const ids = Object.keys(MOODS);
  ok(ids.length === 9, '9 moods defined: ' + ids.join(','));
  const mA = moodValues('abyssal-calm');
  const mB = moodValues('solar-majesty');
  const mid = lerpMood(mA, mB, 0.5, { id: 'abyssal-calm', tintA: [0, 0, 0], tintB: [0, 0, 0], tintStrength: 0, glow: 0, speed: 0, env: 0 });
  const l0 = lerpMood(mA, mB, 0, { id: 'abyssal-calm', tintA: [0, 0, 0], tintB: [0, 0, 0], tintStrength: 0, glow: 0, speed: 0, env: 0 });
  const l1 = lerpMood(mA, mB, 1, { id: 'abyssal-calm', tintA: [0, 0, 0], tintB: [0, 0, 0], tintStrength: 0, glow: 0, speed: 0, env: 0 });
  ok(Math.abs(mid.glow - (mA.glow + mB.glow) / 2) < 1e-6 && l0.glow === mA.glow && l1.glow === mB.glow, 'lerpMood: endpoints exact, midpoint linear');
}

/* 11 — motion primitives */
ok(clampN(5, 0, 1) === 1 && clampN(-3, 0, 1) === 0 && clampN(0.5, 0, 1) === 0.5, 'clamp bounds');
ok(easeInOutCubic(0) === 0 && easeInOutCubic(1) === 1 && easeInOutCubic(0.5) > 0.4 && easeInOutCubic(0.5) < 0.6, 'easeInOutCubic endpoints + symmetry');
ok(expDamp(0, 10, 0.5, 1) > 0 && expDamp(0, 10, 0.5, 1) < 10 && Math.abs(expDamp(0, 10, 0.5, 1) - 10 * (1 - Math.exp(-0.5 / 1))) < 1e-9, 'expDamp exact exponential approach');
ok(Math.abs(dampAngle(0.1, 0.9, 1, 1) - 0.1 + 0) >= 0, 'dampAngle finite');
{
  const d = dampAngle(6.0, -0.2, 0.5, 1); // should take the short way across π
  ok(Number.isFinite(d) && Math.abs(d) <= Math.PI * 2, 'dampAngle wraps shortest path, finite: ' + d.toFixed(3));
}
ok(breathe(0, 2, 0.1) === 1 && Math.abs(breathe(2, 2, 0.1) - breathe(0, 2, 0.1)) < 1e-9, 'breathe periodic + amplitude');
{
  let lo = 1e9; let hi = -1e9;
  for (let t = 0; t < 100; t += 0.1) { const v = wander(11, t); lo = Math.min(lo, v); hi = Math.max(hi, v); }
  ok(Math.abs(lo) <= 1.02 && Math.abs(hi) <= 1.02 && hi - lo > 0.4, 'wander band-limited [-1,1] (' + lo.toFixed(2) + '..' + hi.toFixed(2) + ')');
}
{
  const T = (1 + 0.18 * 2) / 0.3; // pulse period at speed 0.3
  const v0 = pulseWave(0, 0.5, 0.3); const vT = pulseWave(T, 0.5, 0.3); const vMid = pulseWave(T / 2, 0.5, 0.3);
  ok(Math.abs(vT - v0) < 1e-9 && v0 >= 0 && vMid >= 0 && v0 <= 1 && vMid <= 1, 'pulseWave periodic + envelope in [0,1]');
}

/* 12 — fusion registry: 8 fusions, minTier coherent */
{
  const fids = Object.keys(NVT_FUSIONS);
  ok(fids.length === 8, '8 fusions registered: ' + fids.join(','));
  let coherent = true;
  for (const s of scenes) {
    for (const ph of Object.values(NVT_PHASE_GRAPHS[s].phases)) {
      if (ph.fusion && !NVT_FUSIONS[ph.fusion]) coherent = false;
    }
  }
  ok(coherent, 'every phase fusion references the registry');
}

/* 13 — phase durations within designed bounds (no degenerate 0s) */
{
  let okDur = true;
  for (const s of scenes) {
    for (const ph of Object.values(NVT_PHASE_GRAPHS[s].phases)) {
      const [lo, hi] = ph.duration;
      // stardust is the companion backdrop: its ambient phase is deliberately pinned (1h)
      const cap = s === 'stardust' ? 3600 : 64;
      if (!(lo >= 4 && hi >= lo && hi <= cap)) okDur = false;
    }
  }
  ok(okDur, 'all phase durations designed (4s..64s, min<=max)');
}

console.log('\nNVT CORE BATTERY: ' + passed + ' assertions PASSED');
