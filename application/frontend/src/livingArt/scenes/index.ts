/**
 * Living Art scene registry — definitions for the PROJECT HOMING collection.
 * Instances are created lazily by the engine on first selection and disposed
 * on switch/unmount; nothing renders until it is chosen.
 */
import type { LaSceneDef } from '../laTypes';
import { JellyfishScene } from './jellyfish';
import { SunScene } from './sun';
import { MoonScene } from './moon';
import { PlanetsScene } from './planets';
import { ButterfliesScene } from './butterflies';
import { LifeformsScene } from './lifeforms';
import { AuroraScene } from './aurora';
import { NebulaScene } from './nebula';
import { StardustScene } from './stardust';
import { KoiScene } from './koi';
import { WhaleScene } from './whale';
import { StarlingsScene } from './starlings';
import { ForestScene } from './forest';
import { CrystalScene } from './crystal';
import { FlatWorldScene } from './flatWorld';
import { WORLD_IDS, WORLDS } from '../worlds/list';


export const SCENE_DEFS: readonly LaSceneDef[] = [
  {
    id: 'jellyfish',
    label: 'Jellyfish',
    subtitle: 'Bioluminescent deep-sea dancer',
    create: () => new JellyfishScene(),
  },
  {
    id: 'sun',
    label: 'Sun',
    subtitle: 'Living plasma & flares',
    create: () => new SunScene(),
  },
  {
    id: 'moon',
    label: 'Moon',
    subtitle: 'Cratered lunar serenity',
    create: () => new MoonScene(),
  },
  {
    id: 'planets',
    label: 'Planets',
    subtitle: 'Miniature cosmic system',
    create: () => new PlanetsScene(),
  },
  {
    id: 'butterflies',
    label: 'Butterflies',
    subtitle: 'Auroral wing dancers',
    create: () => new ButterfliesScene(),
  },
  {
    id: 'lifeforms',
    label: 'Lifeforms',
    subtitle: 'Original alien bioluminescence',
    create: () => new LifeformsScene(),
  },
  {
    id: 'aurora',
    label: 'Aurora',
    subtitle: 'Polar light veils',
    create: () => new AuroraScene(),
  },
  {
    id: 'nebula',
    label: 'Nebula',
    subtitle: 'Stellar nursery',
    create: () => new NebulaScene(),
  },
  {
    id: 'koi',
    label: 'Koi pond',
    subtitle: 'Carp among lily pads and lotus',
    create: () => new KoiScene(),
  },
  {
    id: 'whale',
    label: 'Humpback',
    subtitle: 'A whale and her calf in the open sea',
    create: () => new WhaleScene(),
  },
  {
    id: 'starlings',
    label: 'Starlings',
    subtitle: 'A murmuration at sunset',
    create: () => new StarlingsScene(),
  },
  {
    id: 'forest',
    label: 'Night forest',
    subtitle: 'A deer, pines and fireflies',
    create: () => new ForestScene(),
  },
  {
    id: 'crystal',
    label: 'Crystal',
    subtitle: 'Glass shapes in 3D that fold into each other',
    create: () => new CrystalScene(),
  },
  {
    id: 'stardust',
    label: 'Stardust',
    subtitle: 'A spiral galaxy of dust',
    create: () => new StardustScene(),
  },
  ...WORLD_IDS.map((id) => ({ id, label: WORLDS[id].label, subtitle: WORLDS[id].subtitle, create: () => new FlatWorldScene(id, WORLDS[id].flat) })),
];
