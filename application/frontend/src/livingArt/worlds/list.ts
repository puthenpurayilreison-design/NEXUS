/**
 * The worlds of Living Art: scenes made in real 3D, each in its own file and loaded only when
 * it is chosen. This list is all that the app knows of them before that: name, group, the two
 * colours of the flat picture shown where 3D does not work, and where the file is.
 *
 * A new world: write `worlds/<id>.ts` (see kit.ts), add its id and its line here. Nothing else.
 */
import type { WorldBuilder } from './kit';

export const WORLD_IDS = ['wolf', 'blackhole', 'clockwork'] as const;
export type WorldId = (typeof WORLD_IDS)[number];
export type WorldGroup = 'Animals' | 'Sea' | 'Space' | 'Nature' | 'Matter';

export interface WorldDef {
  id: WorldId;
  label: string;
  subtitle: string;
  group: WorldGroup;
  /** What a click does, said under the full picture. */
  hint: string;
  /** Sky and ground of the flat stand-in. */
  flat: [string, string];
  load: () => Promise<{ default: WorldBuilder }>;
}

export const WORLDS: Record<WorldId, WorldDef> = {
  wolf: { id: 'wolf', label: 'Wolf', subtitle: 'Alone on a ridge, under the real moon', group: 'Animals', hint: 'It watches the pointer. Click and it howls.', flat: ['#16243f', '#8ea6c8'], load: () => import('./wolf') },
  blackhole: { id: 'blackhole', label: 'Black hole', subtitle: 'Light bent around what gives none back', group: 'Space', hint: 'Move to go around it. Click to throw a star in.', flat: ['#05040a', '#c8642a'], load: () => import('./blackhole') },
  clockwork: { id: 'clockwork', label: 'Clockwork', subtitle: 'A watch without a dial, and it is right', group: 'Matter', hint: 'Click to take it apart, and again to close it.', flat: ['#17130e', '#b08a4a'], load: () => import('./clockwork') },
};

export const isWorld = (id: string): id is WorldId => (WORLD_IDS as readonly string[]).includes(id);
