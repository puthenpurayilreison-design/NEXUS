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
  exposure?: number;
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
export interface CoverData {
  /** address of the picture, from this computer */
  picture: string | null;
  colors: string[];
  progress: number | null;
  /** bytes a second */
  speed: number;
  state: 'loading' | 'joining' | 'done' | 'failed';
  sound: boolean;
}
export interface ToolData {
  press: PressData;
  cover: CoverData;
}
export type ToolId = keyof ToolData;

export const TOOL_WORLDS: { [K in ToolId]: () => Promise<{ default: ToolBuilder<ToolData[K]> }> } = {
  press: () => import('./press'),
  cover: () => import('./cover'),
};
