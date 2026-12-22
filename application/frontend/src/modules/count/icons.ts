/** NX COUNT: the sign of each kind. */
import { Cake, Clapperboard, Gem, GraduationCap, Palette, Plane, Target, type LucideIcon } from 'lucide-react';
import type { Category } from './model';

export const ICONS: Record<Category, LucideIcon> = { birthday: Cake, movie: Clapperboard, travel: Plane, anniversary: Gem, school: GraduationCap, personal: Target, custom: Palette };
