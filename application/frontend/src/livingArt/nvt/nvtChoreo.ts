/**
 * NVT choreography engine (r41) — the phase-based visual choreography state
 * machine (§23.1). Pure logic, DOM-free, unit-testable.
 *
 * Responsibilities:
 *  - sequence a scene's authored phases with seeded, weighted selection;
 *  - run the outgoing-transition state machine (interruptible, cancellable);
 *  - interpolate moods across transitions;
 *  - honour quality-tier gates and reduced-motion phase skips;
 *  - avoid trivial repetition (never the same next phase twice in a row when
 *    an alternative exists);
 *  - expose a deterministic replay path (seeded) for debugging and QA.
 *
 * The engine never touches the DOM and never owns timers: the rendering loop
 * (laEngine) drives advance(dt) with its single rAF, so pausing Home simply
 * stops calling advance — no hidden timers (§23.2).
 */
import { mulberry32 } from '../laUtils';
import type { LaSceneId, LaTier } from '../laTypes';
import { MOODS, lerpMood, moodValues } from './nvtMoods';
import { NVT_PHASE_GRAPHS, NVT_FUSIONS } from './nvtPhaseGraphs';
import type {
  NvtChoreoEvent,
  NvtChoreoListener,
  NvtChoreoSnapshot,
  NvtFusionId,
  NvtMoodValues,
  NvtPhase,
  NvtPhaseContext,
  NvtSceneGraph,
  NvtTransitionState,
  NvtTransitionStyle,
} from './nvtTypes';

const TIER_ORDER: Record<LaTier, number> = { low: 0, medium: 1, high: 2 };

/** Configuration knobs (all bounded — §23.2 "vary within designed ranges"). */
export interface NvtChoreoOptions {
  /** master switch — false pins the scene in its current phase forever */
  autoEvolve: boolean;
  /** minimum quality tier the governor currently sustains */
  tier: LaTier;
  /** reduced motion — signature/fusion phases are skipped */
  reducedMotion: boolean;
  /** global speed envelope multiplier from the intensity setting (0.55..1.35) */
  intensitySpeed: number;
  /** global environment envelope multiplier */
  intensityEnv: number;
  /** session seed for deterministic replay */
  seed?: number;
}

interface TransitionRuntime {
  style: NvtTransitionStyle;
  duration: number;
  elapsed: number;
  from: NvtPhase;
  to: NvtPhase;
  fusion: NvtFusionId | null;
  fusionEdge: boolean;
}

export class NvtChoreographer {
  private graphs: Record<LaSceneId, NvtSceneGraph>;
  private sceneId: LaSceneId;
  private phase: NvtPhase;
  private phaseElapsed = 0;
  private phaseDuration = 30;
  private transition: TransitionRuntime | null = null;
  private mood: NvtMoodValues;
  private fromMood: NvtMoodValues;
  private toMood: NvtMoodValues;
  private rnd: () => number;
  private seed: number;
  private evolutions = 0;
  private lastPhaseId: string | null = null;
  private history: string[] = [];
  private listeners = new Set<NvtChoreoListener>();
  private opts: NvtChoreoOptions;
  /** pending forced next-phase (debug/QA path) */
  private forced: { phaseId: string; style?: NvtTransitionStyle } | null = null;
  private fusionActive: NvtFusionId | null = null;
  private fusionLeft = 0;

  constructor(sceneId: LaSceneId, opts: Partial<NvtChoreoOptions> & { seed?: number }, graphs: Record<LaSceneId, NvtSceneGraph> = NVT_PHASE_GRAPHS) {
    this.graphs = graphs;
    this.opts = {
      autoEvolve: opts.autoEvolve ?? true,
      tier: opts.tier ?? 'medium',
      reducedMotion: opts.reducedMotion ?? false,
      intensitySpeed: opts.intensitySpeed ?? 1,
      intensityEnv: opts.intensityEnv ?? 1,
    };
    this.seed = (opts.seed ?? Math.floor(Math.random() * 0x7fffffff)) >>> 0;
    this.rnd = mulberry32(this.seed);
    this.sceneId = sceneId;
    const graph = graphs[sceneId];
    const intro = graph.phases[graph.intro];
    this.phase = intro ?? Object.values(graph.phases)[0];
    // independent, isolated mood instances (never share arrays with the cache)
    this.mood = this.cloneMood(moodValues(this.phase.mood));
    this.fromMood = this.cloneMood(moodValues(this.phase.mood));
    this.toMood = this.cloneMood(moodValues(this.phase.mood));
    this.phaseDuration = this.rollDuration(this.phase);
  }

  private cloneMood(v: NvtMoodValues): NvtMoodValues {
    return { id: v.id, tintA: [...v.tintA], tintB: [...v.tintB], tintStrength: v.tintStrength, glow: v.glow, speed: v.speed, env: v.env };
  }

  private rollDuration(phase: NvtPhase): number {
    const [min, max] = phase.duration;
    return min + (max - min) * this.rnd();
  }

  on(l: NvtChoreoListener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private emit(e: NvtChoreoEvent): void {
    for (const l of this.listeners) l(e);
  }

  getSeed(): number {
    return this.seed;
  }

  /** Weighted, non-repeating, tier-gated selection of the next phase edge. */
  private pickEdge(from: NvtPhase): { to: string; style: NvtTransitionStyle; duration: [number, number]; fusionGate?: boolean } | null {
    const candidates = from.next.filter((e) => {
      if (this.forced) return e.to === this.forced.phaseId || this.forced.phaseId === from.id;
      return true;
    });
    const pool = (candidates.length > 0 ? candidates : from.next).filter((e) => {
      const target = this.graphs[this.sceneId].phases[e.to];
      if (!target) return false;
      if (this.opts.reducedMotion && (target.reducedMotionSkip || target.intensity === 'signature')) return false;
      if (target.requiresTier && TIER_ORDER[this.opts.tier] < TIER_ORDER[target.requiresTier]) return false;
      if (e.fusionGate && this.opts.reducedMotion) return false;
      if (e.fusionGate) {
        const fusionId = target.fusion;
        if (!fusionId) return false;
        const def = NVT_FUSIONS[fusionId];
        if (!def || TIER_ORDER[this.opts.tier] < TIER_ORDER[def.minTier]) return false;
      }
      // avoid trivial immediate repetition when an alternative exists
      if (e.to === this.lastPhaseId && from.next.length > 1 && !this.forced) return false;
      return true;
    });
    const finalPool = pool.length > 0 ? pool : from.next.filter((e) => e.to !== this.lastPhaseId);
    const usable = finalPool.length > 0 ? finalPool : from.next;
    if (usable.length === 0) return null;
    let total = 0;
    for (const e of usable) total += Math.max(0, e.weight);
    let roll = this.rnd() * total;
    for (const e of usable) {
      roll -= Math.max(0, e.weight);
      if (roll <= 0) return { to: e.to, style: e.style, duration: e.transition, fusionGate: e.fusionGate };
    }
    const last = usable[usable.length - 1];
    return { to: last.to, style: last.style, duration: last.transition, fusionGate: last.fusionGate };
  }

  /** Begin the outgoing transition from the current phase. */
  private beginTransition(edge: { to: string; style: NvtTransitionStyle; duration: [number, number]; fusionGate?: boolean }): void {
    const graph = this.graphs[this.sceneId];
    const to = graph.phases[edge.to];
    if (!to) return;
    const duration = Math.max(0.4, edge.duration[0] + (edge.duration[1] - edge.duration[0]) * this.rnd());
    this.fusionLeft = this.fusionT();
    const fusionEdge = !!to.fusion && !!edge.fusionGate;
    this.transition = {
      style: edge.style,
      duration,
      elapsed: 0,
      from: this.phase,
      to,
      fusion: fusionEdge ? (to.fusion ?? null) : this.fusionActive,
      fusionEdge,
    };
    this.fromMood = this.cloneMood(this.mood);
    this.toMood = this.cloneMood(moodValues(to.mood));
    this.emit({ type: 'transition-start', sceneId: this.sceneId, phaseId: this.phase.id, style: edge.style });
  }

  private completeTransition(): void {
    if (!this.transition) return;
    const prevId = this.phase.id;
    this.phase = this.transition.to;
    this.phaseElapsed = 0;
    this.phaseDuration = this.rollDuration(this.phase);
    this.evolutions++;
    this.lastPhaseId = prevId;
    // fusion activation: only gated fusion edges (or fusion phases entered
    // without a gate) arm the secondary subject
    this.fusionActive = this.phase.fusion ?? null;
    this.history.push(this.phase.id);
    if (this.history.length > 24) this.history.shift();
    this.emit({ type: 'phase-start', sceneId: this.sceneId, phaseId: this.phase.id });
    this.emit({ type: 'transition-end', sceneId: this.sceneId, phaseId: this.phase.id, style: this.transition.style });
    this.transition = null;
  }

  /**
   * Advance the state machine by dt seconds (clamped by the caller). When
   * autoEvolve is false the scene stays pinned in its current phase.
   */
  advance(dt: number): void {
    if (!this.opts.autoEvolve || this.opts.reducedMotion) {
      this.updateMood(dt);
      return;
    }
    if (this.transition) {
      this.transition.elapsed += dt;
      this.updateMood(dt);
      if (this.transition.elapsed >= this.transition.duration) this.completeTransition();
      return;
    }
    this.phaseElapsed += dt;
    this.updateMood(dt);
    if (this.phaseElapsed >= this.phaseDuration) {
      const forcedPhase = this.forced?.phaseId;
      if (forcedPhase) {
        const graph = this.graphs[this.sceneId];
        const target = graph.phases[forcedPhase];
        if (target && target.id !== this.phase.id) {
          this.beginTransition({ to: forcedPhase, style: this.forced?.style ?? 'dissolve', duration: [0.8, 1.2] });
          this.forced = null;
          this.completeTransition();
          return;
        }
        this.forced = null;
      }
      const edge = this.pickEdge(this.phase);
      if (edge) this.beginTransition(edge);
      else this.phaseElapsed = 0;
    }
  }

  /** Mood interpolation follows transition progress with soft easing. */
  private updateMood(_dt: number): void {
    if (!this.transition) {
      const target = moodValues(this.phase.mood);
      this.mood.id = target.id;
      this.mood.tintStrength = target.tintStrength;
      this.mood.glow = target.glow;
      this.mood.speed = target.speed;
      this.mood.env = target.env;
      for (let i = 0; i < 3; i++) {
        this.mood.tintA[i] = target.tintA[i];
        this.mood.tintB[i] = target.tintB[i];
      }
      return;
    }
    const p = Math.min(1, this.transition.elapsed / this.transition.duration);
    lerpMood(this.fromMood, this.toMood, p, this.mood);
  }

  /** Scene switch — resets to the target graph's intro phase. */
  setScene(sceneId: LaSceneId): void {
    if (sceneId === this.sceneId && this.phase) return;
    this.sceneId = sceneId;
    this.transition = null;
    this.fusionActive = null;
    this.history = [];
    this.lastPhaseId = null;
    const graph = this.graphs[sceneId];
    this.phase = graph.phases[graph.intro] ?? Object.values(graph.phases)[0];
    this.phaseElapsed = 0;
    this.phaseDuration = this.rollDuration(this.phase);
    this.mood = this.cloneMood(moodValues(this.phase.mood));
    this.fromMood = this.cloneMood(this.mood);
    this.toMood = this.cloneMood(this.mood);
    this.emit({ type: 'scene-start', sceneId, phaseId: this.phase.id });
    this.emit({ type: 'phase-start', sceneId, phaseId: this.phase.id });
  }

  /** Update live options (governor tier, reduced motion, autoEvolve). */
  setOptions(patch: Partial<NvtChoreoOptions>): void {
    this.opts = { ...this.opts, ...patch };
  }

  /** Debug/QA: force a specific phase immediately (seeded replay support). */
  forcePhase(phaseId: string, _style: NvtTransitionStyle = 'dissolve'): void {
    const graph = this.graphs[this.sceneId];
    if (!graph.phases[phaseId]) return;
    if (this.transition) {
      this.transition = null;
    }
    const prevMood = this.cloneMood(this.mood);
    this.phase = graph.phases[phaseId];
    this.phaseElapsed = 0;
    this.phaseDuration = this.rollDuration(this.phase);
    this.fusionActive = this.phase.fusion ?? null;
    this.mood = this.cloneMood(moodValues(this.phase.mood));
    this.fromMood = prevMood;
    this.toMood = this.cloneMood(this.mood);
    this.evolutions++;
    this.history.push(phaseId);
    if (this.history.length > 24) this.history.shift();
    this.emit({ type: 'phase-start', sceneId: this.sceneId, phaseId: phaseId });
  }

  /** Debug/QA: force a styled transition to a phase immediately (overlay QA). */
  forceTransition(phaseId: string, style: NvtTransitionStyle = 'dissolve'): void {
    const graph = this.graphs[this.sceneId];
    const target = graph.phases[phaseId];
    if (!target || this.transition || phaseId === this.phase.id) return;
    this.beginTransition({ to: phaseId, style, duration: [0.9, 1.1], fusionGate: !!target.fusion });
  }

  /** Debug/QA: queue a phase to enter at the next natural evolution. */
  queuePhase(phaseId: string, style?: NvtTransitionStyle): void {
    this.forced = { phaseId, style };
  }

  /** Debug/QA: end the current phase now, the natural way. */
  nextPhase(): void {
    this.phaseElapsed = this.phaseDuration;
  }

  /** Cancel any running transition, snapping mood to the current phase. */
  cancelTransition(): void {
    if (!this.transition) return;
    this.transition = null;
    this.mood = this.cloneMood(moodValues(this.phase.mood));
  }

  /** Per-frame phase context for scene adapters (single object, reused). */
  buildContext(out: NvtPhaseContext): NvtPhaseContext {
    const phase = this.phase;
    const glowMul = phase.glowMul ?? 1;
    const envMul = phase.envMul ?? 1;
    const speedMul = phase.speedMul ?? 1;
    out.phaseId = phase.id;
    out.label = phase.label;
    out.intensity = phase.intensity;
    out.glowMul = glowMul;
    out.phaseT = this.transition ? 1 : Math.min(1, this.phaseElapsed / Math.max(0.001, this.phaseDuration));
    out.mood = this.mood;
    out.envMul = envMul * this.mood.env * this.opts.intensityEnv;
    out.speedMul = speedMul * this.mood.speed * this.opts.intensitySpeed;
    out.fusion = this.fusionActive;
    out.fusionT = this.fusionT();
    out.transitioning = this.transition !== null;
    out.fromPhaseId = this.transition ? this.transition.from.id : null;
    return out;
  }

  /** Fusion blend: ramps in over the first 30% of a fusion phase, ramps out over the last 20%. */
  private fusionT(): number {
    if (!this.fusionActive) return 0;
    if (this.transition) {
      const p = Math.min(1, this.transition.elapsed / this.transition.duration);
      const leaving = this.phase.fusion === this.fusionActive;
      const entering = this.transition.to.fusion === this.fusionActive;
      if (leaving && !entering) return this.fusionLeft * (1 - p); // from where it was, not from full
      if (entering) return Math.max(this.fusionLeft * (1 - p), 0);
      return 0;
    }
    const total = Math.max(0.001, this.phaseDuration);
    const inT = Math.min(1, this.phaseElapsed / (total * 0.3));
    const remain = Math.max(0, total - this.phaseElapsed);
    const outT = Math.min(1, remain / (total * 0.2));
    return Math.min(inT, outT);
  }

  /** Overlay transition state for the fade-canvas painter (null when idle). */
  overlayTransition(): NvtTransitionState | null {
    if (!this.transition) return null;
    return {
      style: this.transition.style,
      progress: Math.min(1, this.transition.elapsed / Math.max(0.001, this.transition.duration)),
      fromPhaseId: this.transition.from.id,
      toPhaseId: this.transition.to.id,
    };
  }

  snapshot(): NvtChoreoSnapshot {
    return {
      sceneId: this.sceneId,
      phaseId: this.phase.id,
      label: this.phase.label,
      intensity: this.phase.intensity,
      phaseElapsed: Math.round(this.phaseElapsed * 10) / 10,
      phaseDuration: Math.round(this.phaseDuration * 10) / 10,
      mood: this.phase.mood,
      fusion: this.fusionActive,
      transitioning: this.transition !== null,
      transition: this.overlayTransition(),
      seed: this.seed,
      evolutions: this.evolutions,
    };
  }

  /** Recent phase ids (QA evidence — bounded ring buffer). */
  phaseHistory(): string[] {
    return [...this.history];
  }
}

/**
 * Validate a scene graph — used by unit tests and by the QA harness:
 * every phase must exist, have valid outgoing edges and reachable structure.
 */
export function validateGraphs(graphs: Record<LaSceneId, NvtSceneGraph>): string[] {
  const problems: string[] = [];
  const moods = MOODS;
  for (const sceneId of Object.keys(graphs) as LaSceneId[]) {
    const graph = graphs[sceneId];
    if (!graph.phases[graph.intro]) problems.push(`${sceneId}: missing intro phase ${graph.intro}`);
    for (const phase of Object.values(graph.phases)) {
      if (!moods[phase.mood]) problems.push(`${sceneId}/${phase.id}: unknown mood ${phase.mood}`);
      if (!phase.duration || phase.duration[0] <= 0 || phase.duration[1] < phase.duration[0]) {
        problems.push(`${sceneId}/${phase.id}: invalid duration range`);
      }
      if (phase.next.length === 0 && phase.id !== 'ambient') {
        problems.push(`${sceneId}/${phase.id}: dead-end phase (no outgoing edges)`);
      }
      for (const edge of phase.next) {
        if (!graph.phases[edge.to]) problems.push(`${sceneId}/${phase.id}: edge to missing phase ${edge.to}`);
        if (edge.weight <= 0) problems.push(`${sceneId}/${phase.id}: non-positive edge weight`);
        const [tmin, tmax] = edge.transition;
        if (tmin <= 0.2 || tmax < tmin) problems.push(`${sceneId}/${phase.id}: invalid transition range`);
        if (edge.fusionGate) {
          const target = graph.phases[edge.to];
          if (!target?.fusion) problems.push(`${sceneId}/${phase.id}: fusionGate edge to phase without fusion`);
        }
      }
      if (phase.fusion) {
        const def = NVT_FUSIONS[phase.fusion];
        if (!def) problems.push(`${sceneId}/${phase.id}: unknown fusion ${phase.fusion}`);
        else if (!def.scenes.includes(sceneId)) problems.push(`${sceneId}/${phase.id}: fusion ${phase.fusion} not art-directed for scene`);
      }
    }
    // reachability from intro
    const seen = new Set<string>([graph.intro]);
    const queue = [graph.intro];
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const edge of graph.phases[cur]?.next ?? []) {
        if (!seen.has(edge.to)) {
          seen.add(edge.to);
          queue.push(edge.to);
        }
      }
    }
    for (const id of Object.keys(graph.phases)) {
      if (!seen.has(id)) problems.push(`${sceneId}/${id}: unreachable from intro`);
    }
  }
  return problems;
}
