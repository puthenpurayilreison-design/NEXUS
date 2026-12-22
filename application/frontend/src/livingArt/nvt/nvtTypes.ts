/**
 * NVT — NEXUS VISUAL TECHNOLOGY (r41) — core type contracts.
 *
 * NVT is the Home-only visual subsystem introduced by NEXUS-AGIHP (R41). It
 * layers a phase-based choreography engine, a mood system, a transition
 * library and scene-fusion rules on top of the Living Art experience.
 *
 * Rendering is intentionally dual-tier:
 *  - NVT-3D (three.js, lazily imported, original procedural geometry) for the
 *    subjects where real 3D geometry materially improves realism.
 *  - NVT-2D (the R40 Canvas 2D engine, upgraded) for stylized subjects and as
 *    the universal Safe fallback when WebGL is unavailable or lost.
 *
 * Everything here is pure data/logic unless explicitly noted; the DOM-free
 * modules are unit-testable in isolation.
 */
import { WORLD_IDS, type WorldId } from '../worlds/list';
import type { LaSceneId, LaTier } from '../laTypes';

/* --------------------------------------------------------------- renderer */

export type NvtRendererKind = 'nvt3d' | 'nvt2d';

/** Scenes that have a native NVT-3D implementation. */
export type NvtNativeId = 'jellyfish' | 'sun' | 'moon' | 'planets';
export type Nvt3dSceneId = NvtNativeId | WorldId;

export const NVT_3D_SCENES: readonly Nvt3dSceneId[] = ['jellyfish', 'sun', 'moon', 'planets', ...WORLD_IDS];

/* ------------------------------------------------------------------ moods */

export type MoodId =
  | 'abyssal-calm'
  | 'solar-majesty'
  | 'lunar-silence'
  | 'orbital-wonder'
  | 'ethereal-flight'
  | 'biolum-dream'
  | 'aurora-reverie'
  | 'deep-cosmos'
  | 'nexus-signature';

/**
 * A mood is a coordinated visual language: palette tint, exposure, contrast,
 * accent bias and motion character. Moods are interpolated — never applied as
 * abrupt global hue shifts.
 */
export interface MoodDef {
  id: MoodId;
  /** warm/cool backdrop tint pair (hex) blended by the scene backdrop painter */
  tintA: string;
  tintB: string;
  /** backdrop tint strength multiplier applied to paintBackdrop extraTint */
  tintStrength: number;
  /** emissive/glow gain multiplier */
  glow: number;
  /** motion speed multiplier envelope centre */
  speed: number;
  /** environment (particle/dust) density multiplier envelope centre */
  env: number;
}

export type NvtIntensity = 'quiet' | 'ambient' | 'expressive' | 'signature';

/* ----------------------------------------------------------------- phases */

export type NvtTransitionStyle =
  | 'dissolve'
  | 'veil'
  | 'bloom-rise'
  | 'eclipse-wipe'
  | 'starfield-reveal'
  | 'ripple'
  | 'aurora-sweep'
  | 'portal';

/**
 * One authored visual phase of a scene. Phases are data — the choreography
 * engine sequences them; scene adapters render them.
 */
export interface NvtPhase {
  /** unique within its scene graph, e.g. 'pulse-awakening' */
  id: string;
  label: string;
  mood: MoodId;
  intensity: NvtIntensity;
  /** [min, max] seconds in this phase before evolving */
  duration: [number, number];
  /** environment density multiplier applied on top of the mood envelope */
  envMul?: number;
  /** motion speed multiplier applied on top of the mood envelope */
  speedMul?: number;
  /** emissive/glow gain multiplier applied on top of the mood envelope */
  glowMul?: number;
  /** fusion secondary subject active during this phase (null = none) */
  fusion?: NvtFusionId | null;
  /** minimum quality tier required to enter (governor may skip the edge) */
  requiresTier?: LaTier;
  /** weighted candidate (phase, style) evolutions out of this phase */
  next: NvtPhaseEdge[];
  /** true when the phase is skipped entirely under reduced motion */
  reducedMotionSkip?: boolean;
}

export interface NvtPhaseEdge {
  to: string;
  weight: number;
  style: NvtTransitionStyle;
  /** [min, max] seconds for the outgoing transition */
  transition: [number, number];
  /** edge only taken when a fusion is desired (rare edges) */
  fusionGate?: boolean;
}

export interface NvtSceneGraph {
  /** phase entered on scene arrival */
  intro: string;
  phases: Record<string, NvtPhase>;
}

/* ----------------------------------------------------------------- fusion */

export type NvtFusionId =
  | 'aurora-ribbon'
  | 'biolum-bloom'
  | 'orbital-dust'
  | 'eclipse'
  | 'moon-transit'
  | 'nebula-veil'
  | 'starfield-reveal'
  | 'pulse-exchange';

export interface NvtFusionDef {
  id: NvtFusionId;
  label: string;
  /** cost class used by the performance governor */
  cost: 'light' | 'medium' | 'heavy';
  /** minimum quality tier for the fusion to activate */
  minTier: LaTier;
  /** scenes this fusion is art-directed for */
  scenes: readonly LaSceneId[];
}

/* ---------------------------------------------------------- runtime state */

/** Interpolated mood values handed to scene adapters every frame. */
export interface NvtMoodValues {
  id: MoodId;
  tintA: [number, number, number];
  tintB: [number, number, number];
  tintStrength: number;
  glow: number;
  speed: number;
  env: number;
}

export interface NvtPhaseContext {
  phaseId: string;
  label: string;
  intensity: NvtIntensity;
  /** 0..1 progress through the current phase duration */
  phaseT: number;
  mood: NvtMoodValues;
  /** phase-level glow multiplier (scene brightness envelope, r41) */
  glowMul: number;
  /** combined env multiplier (mood envelope × phase multiplier × governor) */
  envMul: number;
  /** combined speed multiplier */
  speedMul: number;
  /** seconds of scene time already passed at that speed: use it for anything
   *  that turns, never `time * speedMul`, which jumps when the speed changes */
  flow: number;
  /** active fusion (null when none) */
  fusion: NvtFusionId | null;
  /** fusion blend 0..1 (enters with the phase, exits before it ends) */
  fusionT: number;
  /** true during a choreography transition between phases */
  transitioning: boolean;
  /** outgoing phase id while transitioning */
  fromPhaseId: string | null;
}

export interface NvtTransitionState {
  style: NvtTransitionStyle;
  /** 0..1 */
  progress: number;
  fromPhaseId: string;
  toPhaseId: string;
}

export interface NvtChoreoSnapshot {
  sceneId: LaSceneId;
  phaseId: string;
  label: string;
  intensity: NvtIntensity;
  phaseElapsed: number;
  phaseDuration: number;
  mood: MoodId;
  fusion: NvtFusionId | null;
  transitioning: boolean;
  transition: NvtTransitionState | null;
  /** deterministic session seed (for bug reports) */
  seed: number;
  /** number of completed phase evolutions this session */
  evolutions: number;
}

export interface NvtChoreoEvent {
  type: 'phase-start' | 'phase-end' | 'transition-start' | 'transition-end' | 'scene-start';
  sceneId: LaSceneId;
  phaseId: string;
  /** transition style when type is transition-* */
  style?: NvtTransitionStyle;
}

export type NvtChoreoListener = (e: NvtChoreoEvent) => void;
