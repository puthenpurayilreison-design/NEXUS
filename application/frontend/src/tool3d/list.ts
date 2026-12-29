/** The 3D pictures of the tools: each in a file of its own, loaded when its tool first needs it. */
import type { Kit } from '../livingArt/worlds/kit';
import type * as T from 'three';

export interface ToolFrame {
  dt: number;
  t: number;
  px: number;
  py: number;
  inside: boolean;
  light: boolean;
}
export interface ToolWorld<D> {
  scene: T.Scene;
  camera: T.PerspectiveCamera;
  /** Moves toward the data. Gives back false when nothing moves any more: the drawing then rests. */
  update(f: ToolFrame, data: D): boolean;
  click?(x: number, y: number): void;
  resize?(w: number, h: number): void;
  /** does at once what is otherwise spread over many pictures: for a single one */
  settle?(): void;
  /** draws once, tiny and before it is shown, all that comes into the picture only later: whatever a graphics card does at a first drawing is then done */
  rehearse?(draw: () => void): void;
  /** this computer is slow: 1 is everything, 0.5 is half of what is countable */
  ease?(share: number): void;
  exposure?: number;
  /** most points worth drawing, for scenes that fill the window */
  maxPixels?: number;
  /** pictures a second that are enough; all that the screen can show where nothing is said */
  fps?: number;
  /** colours as they are, for pictures of the user */
  plain?: boolean;
}
export type ToolBuilder<D> = (kit: Kit, data: D) => ToolWorld<D> | Promise<ToolWorld<D>>;

export interface PressData {
  mode: 'idle' | 'waiting' | 'work' | 'done';
  /** 0..1, or null while the engine has no number yet */
  progress: number | null;
  /** how much is left of the file at the end, 0..1, only when it is known */
  left: number | null;
  ext: string;
  color: string;
}
/** How far a wait has got, 0..1, and whether it is over. */
export interface WaitData {
  part: number;
  here: boolean;
  /** in a widget: words above and below the picture, not only below */
  mid?: boolean;
}
/** Which part of the credits, 0 to 3. */
export interface CosmosData {
  act: number;
  gold: boolean;
  /** seconds since this part began, from the clock of the film; without it the part stands as at its end */
  time?: () => number;
  /** the film is stopped */
  held?: boolean;
}
export interface ToolData {
  press: PressData;
  voyage: WaitData;
  hourglass: WaitData;
  cosmos: CosmosData;
}
export type ToolId = keyof ToolData;

export const TOOL_WORLDS: { [K in ToolId]: () => Promise<{ default: ToolBuilder<ToolData[K]> }> } = {
  press: () => import('./press'),
  voyage: () => import('./voyage'),
  hourglass: () => import('./hourglass'),
  cosmos: () => import('./cosmos'),
};
