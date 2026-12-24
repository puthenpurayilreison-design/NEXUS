/** The pictures a page of Home can have. The names are what is kept. */
import { BookOpen, Briefcase, Clapperboard, Coffee, Cpu, Folder, Gamepad2, Heart, House, Moon, Music, Palette, Plane, School, SquareDashed, Star, Sun, Trophy } from 'lucide-react';
import type { Icon } from './faces/parts';

export const PAGE_ICONS: Record<string, Icon> = { house: House, school: School, cpu: Cpu, folder: Folder, star: Star, heart: Heart, 'book-open': BookOpen, briefcase: Briefcase, 'gamepad-2': Gamepad2, music: Music, clapperboard: Clapperboard, plane: Plane, trophy: Trophy, palette: Palette, coffee: Coffee, sun: Sun, moon: Moon, 'square-dashed': SquareDashed };
export const iconOf = (name: string): Icon => PAGE_ICONS[name] ?? House;
