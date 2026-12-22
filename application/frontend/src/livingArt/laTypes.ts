/**
 * NEXUS PROJECT HOMING — Living Art type contracts.
 *
 * Canvas 2D rendering decision (r39): see R39_REPORT §2. Zero external
 * dependencies; every object is procedurally drawn, lazily instantiated and
 * fully disposed. Scenes are pure visual experiences — no data, no backend.
 */

import { WORLD_IDS, type WorldId } from './worlds/list';

export type LaSceneId =
  | WorldId
  | 'jellyfish'
  | 'sun'
  | 'moon'
  | 'planets'
  | 'butterflies'
  | 'lifeforms'
  | 'aurora'
  | 'nebula'
  | 'koi'
  | 'whale'
  | 'starlings'
  | 'forest'
  | 'crystal'
  | 'stardust';

export const LA_SCENE_IDS: readonly LaSceneId[] = [
  'jellyfish',
  'sun',
  'moon',
  'planets',
  'butterflies',
  'lifeforms',
  'aurora',
  'nebula',
  'koi',
  'whale',
  'starlings',
  'forest',
  'crystal',
  'stardust',
  ...WORLD_IDS,
] as const;

/** r42: compact artwork footprint (px side, CSS) */
export type LaSizeMode = 'small' | 'medium' | 'large';
/** r42: which side of the two-sided Home composition hosts the artwork */
export type LaSide = 'left' | 'right';
/**
 * r42: 'auto' lets the engine rotate through all scenes with seeded,
 * non-repeating cadence (Living Rhythm scene evolution).
 */
export type LaSceneChoice = 'auto' | LaSceneId;
export type LaIntensity = 'low' | 'balanced' | 'high';
export type LaQuality = 'auto' | 'high' | 'medium' | 'low';
export type LaTier = 'high' | 'medium' | 'low';

/**
 * r42 runtime state of the Living Art engine — the UI must bind to THIS,
 * never to settings intent. 'running' means the rAF loop actually advanced
 * a frame within the last 2 seconds.
 */
export type LaRuntimeState =
  | 'running'
  | 'idle-init'
  | 'paused-disabled'
  | 'paused-motion'
  | 'paused-hidden'
  | 'paused-offscreen'
  | 'degraded'
  | 'failed';

export interface LaSettings {
  enabled: boolean;
  scene: LaSceneChoice;
  /** compact artwork footprint (r42: replaced the old stage size union) */
  size: LaSizeMode;
  /** r42: two-sided Home composition side (widgets take the opposite side) */
  side: LaSide;
  intensity: LaIntensity;
  quality: LaQuality;
  /** NVT Living Rhythm: automatic phase choreography AND scene rotation */
  autoEvolve: boolean;
  /** r42: Living-Art-specific reduced motion (ORs with the global policy) */
  reducedMotion: boolean;
}

export interface LaThemeSnapshot {
  appearance: 'dark' | 'light';
  themeId: 'nexus' | 'glassmorphism' | 'gold' | 'classic';
  accentHex: string;
  motionReduced: boolean;
}

export interface LaPointer {
  x: number;
  y: number;
  inside: boolean;
  /** increments on every click; last click coords in x/y */
  clicks: number;
}

export interface LaFrameState {
  g: CanvasRenderingContext2D;
  w: number;
  h: number;
  /** fixed/clamped delta seconds since previous frame */
  dt: number;
  /** scene-local accumulated seconds (pauses do not jump) */
  time: number;
  tier: LaTier;
  /** multiplier derived from intensity setting: low 0.55 / balanced 1 / high 1.35 */
  intensity: number;
  theme: LaThemeSnapshot;
  pointer: LaPointer;
  /** r41 NVT: active choreography phase context (null for ambient/companion) */
  phase?: import('./nvt/nvtTypes').NvtPhaseContext | null;
}

export interface LaScene {
  readonly id: LaSceneId;
  init(s: LaFrameState): void;
  /** called every animation tick — update + render */
  frame(s: LaFrameState): void;
  /** backing store or tier changed — rebuild size-dependent caches */
  resize(s: LaFrameState): void;
  click(x: number, y: number, s: LaFrameState): void;
  dispose(): void;
  /** bounded live particle count for telemetry */
  particleCount(): number;
}

export interface LaSceneDef {
  id: LaSceneId;
  label: string;
  subtitle: string;
  create(): LaScene;
}
