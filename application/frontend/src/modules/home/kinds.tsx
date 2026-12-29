/** Everything that can lie on Home: what it is called, the sizes it can have, how much it matters, and who draws it. */
import React from 'react';
import { Activity, AppWindow, BatteryFull, Bot, CalendarClock, CalendarDays, CalendarHeart, Clock3, CloudSun, Earth, FileClock, Gauge, GraduationCap, HardDrive, Hourglass, Images, LayoutGrid, ListTodo, Lock, Mail, Palette, School, Sparkles, StickyNote, Timer, TimerReset, TrendingUp, Wifi, Loader } from 'lucide-react';
import { lastOverview } from '../../state/overview';
import { FINE } from './grid';
import { BatteryFace, CleanerFace, MetricFace, NetworkFace, ProcessesFace, StorageFace } from './faces/Computer';
import { ListFace, NextFace, RingFace } from './faces/Count';
import type { FaceProps, Icon } from './faces/parts';
import { ClockFace, FocusFace, MonthFace, ProgressFace, TimetableFace, WorldFace } from './faces/Time';
import { WeatherFace } from './faces/Weather';
import { ArtFace } from './faces/Art';
import { AskFace, MailFace, NoteFace, PhotoFace, StudyFace, TodoFace, ToolsFace } from './faces/Yours';

export const TOPICS = ['Time', 'Yours', 'This computer', 'Tools', 'Files'] as const;
type Box = [number, number];
export interface Kind {
  id: string;
  label: string;
  text: string;
  icon: Icon;
  topic: number;
  /** The place it takes at first; the least and the most it can have (columns of twelve, rows of an eighth). */
  first: Box;
  least: Box;
  most: Box;
  /** The sizes of a tap, from small to large. */
  sizes: Box[];
  /** How many rows it can be stretched by to meet its neighbour, and how much it matters (0–100). */
  give: number;
  weight: number;
  /** A block of NEXUS: as high as what is in it, drawn by the page, one of each. */
  own?: boolean;
  /** One of each on a page is enough. */
  one?: boolean;
  /** Something can be chosen for it. */
  asks?: boolean;
  /** With a picture or a colour of its own: the material of the page does not change it. */
  full?: boolean;
  face?: React.FC<FaceProps>;
  /** Why it cannot be added now, if it cannot. */
  not?: () => string | null;
}
/** Living Art: small, medium, large. Also chosen in Settings. */
export const ART: Box[] = [[4, FINE], [6, 13], [8, 20]];
const S = FINE, SM: Box = [2, S], WI: Box = [4, S], LA: Box = [4, 2 * S];
const k = (id: string, label: string, topic: number, icon: Icon, text: string, first: Box, rest: Partial<Kind>): Kind => ({ id, label, topic, icon, text, first, one: rest.own, least: [2, S], most: [12, 40], sizes: [SM, WI, LA], give: 5, weight: 40, ...rest });

export const KINDS: Kind[] = [
  k('next', 'Next up', 0, CalendarHeart, 'Always the nearest event, with its picture or poster. Scroll on it to look further ahead.', WI, { face: NextFace, asks: true, full: true, weight: 80, give: 6, most: [8, 24] }),
  k('ring', 'Ring', 0, TimerReset, 'The days left, and how much of the wait is over.', SM, { face: RingFace, asks: true, full: true, weight: 58, give: 3, most: [6, 20] }),
  k('list', 'Coming up', 0, CalendarClock, 'What comes next, one after the other.', [4, 12], { face: ListFace, sizes: [WI, [4, 12], LA], least: [3, 6], most: [8, 32], weight: 60, give: 10 }),
  k('clock', 'Clock', 0, Clock3, 'With hands or with digits, here or in another city.', SM, { face: ClockFace, asks: true, weight: 62, least: [2, 5], most: [8, 24], give: 4 }),
  k('weather', 'Weather', 0, CloudSun, 'Now, the next hours and the week, in the city you choose.', WI, { face: WeatherFace, asks: true, full: true, weight: 70, most: [8, 28], give: 6 }),
  k('month', 'Month', 0, CalendarDays, 'The month, with your countdowns on their days.', [4, 13], { face: MonthFace, sizes: [[3, 13], [4, 13], [4, 16]], least: [3, 12], most: [6, 22], weight: 50, give: 5 }),
  k('timetable', 'Timetable', 0, School, 'The lesson now, the next one, and how long is left.', LA, { face: TimetableFace, asks: true, sizes: [WI, LA, [4, 20]], least: [3, S], most: [8, 32], weight: 74, give: 10 }),
  k('focus', 'Study timer', 0, Timer, 'Work, a break, work again. It goes on while you are on other pages.', SM, { face: FocusFace, asks: true, sizes: [SM, WI, [4, 12]], most: [6, 20], weight: 54, give: 4 }),
  k('world', 'World clock', 0, Earth, 'What time it is where the people you know are.', WI, { face: WorldFace, asks: true, sizes: [[3, S], WI, LA], least: [3, 6], most: [12, 28], weight: 40, give: 8 }),
  k('progress', 'Gone so far', 0, Hourglass, 'How much of today, the week, the month and the year is over.', WI, { face: ProgressFace, asks: true, least: [2, 5], most: [8, 20], weight: 30, give: 6 }),
  k('todo', 'To do', 1, ListTodo, 'Write a day with it, and it is put in its place: “Maths ex. 5 tomorrow”.', [4, 12], { face: TodoFace, asks: true, sizes: [WI, [4, 12], LA], least: [3, S], most: [8, 40], weight: 66, give: 16 }),
  k('note', 'Note', 1, StickyNote, 'Your own words, kept as you write.', [3, S], { face: NoteFace, asks: true, sizes: [SM, WI, LA], least: [2, 5], most: [12, 40], weight: 44, give: 20 }),
  k('photo', 'Pictures', 1, Images, 'One of your pictures, or many that take turns.', [4, 12], { face: PhotoFace, asks: true, full: true, sizes: [SM, WI, LA], most: [12, 40], weight: 36, give: 24 }),
  k('metric', 'One reading', 2, Gauge, 'Processor, graphics, memory or storage, on its own.', SM, { face: MetricFace, asks: true, sizes: [SM, WI, [4, 12]], most: [8, 20], weight: 46, give: 3 }),
  k('telemetry', 'Performance', 2, Activity, 'Processor, graphics, memory and storage, with the last minutes.', [8, 22], { own: true, least: [6, S], most: [12, 60], sizes: [[6, 22], [8, 22], [12, 22]], weight: 86, give: 10 }),
  k('art', 'Living Art', 1, Palette, 'A small world in 3D, alive on your page. A tap opens it in the whole window.', ART[1], { one: true, face: ArtFace, full: true, least: [2, 6], most: [12, 40], sizes: ART, weight: 88, give: 16 }),
  k('network', 'Network', 2, Wifi, 'What comes in and what goes out, now.', WI, { face: NetworkFace, least: [3, 6], most: [8, 20], sizes: [[3, S], WI, [6, 10]], weight: 38, give: 6 }),
  k('storage', 'Drives', 2, HardDrive, 'How much room every drive has left.', WI, { face: StorageFace, least: [3, 6], most: [8, 24], sizes: [[3, S], WI, LA], weight: 34, give: 8 }),
  k('processes', 'Programs', 2, TrendingUp, 'What works the most, or holds the most memory.', [4, 12], { face: ProcessesFace, asks: true, least: [3, 7], most: [8, 28], sizes: [WI, [4, 12], LA], weight: 32, give: 8 }),
  k('battery', 'Battery', 2, BatteryFull, 'How full it is, and whether it is charging.', SM, { face: BatteryFace, least: [2, 6], most: [6, 14], sizes: [SM, WI], weight: 42, give: 3, not: () => (lastOverview()?.system.battery.available === false ? 'This computer has no battery' : null) }),
  k('cleaner', 'Safe to clear', 2, Sparkles, 'What the last look found, one tap from cleaning.', SM, { face: CleanerFace, least: [2, 6], most: [6, 14], sizes: [SM, WI], weight: 28, give: 3 }),
  k('tools', 'Your tools', 3, AppWindow, 'One tool as a large button, or a few together.', WI, { face: ToolsFace, asks: true, least: [2, 4], most: [12, 24], weight: 56, give: 5 }),
  k('quick_launch', 'All tools', 3, LayoutGrid, 'Every tool, one tap away.', [12, 7], { own: true, least: [6, 5], most: [12, 40], sizes: [[8, 12], [10, 12], [12, 7]], weight: 48, give: 2 }),
  k('ask', 'Ask the AI', 3, Bot, 'A question, answered on the AI page.', [6, 5], { face: AskFace, least: [3, 5], most: [12, 10], sizes: [[4, 5], [6, 5], [12, 5]], weight: 52, give: 3 }),
  k('study', 'Study', 3, GraduationCap, 'The questions to go over today, and how many days are left before a test.', SM, { face: StudyFace, sizes: [SM, WI, LA], least: [2, 6], most: [8, 24], weight: 55, give: 5 }),
  k('vault', 'Private Vault', 3, Lock, 'Whether it is locked, and what is inside.', [6, 8], { own: true, least: [3, 5], most: [12, 40], sizes: [[4, 8], [6, 8], [12, 6]], weight: 34, give: 5 }),
  k('mail', 'Temp Mail', 3, Mail, 'Your throwaway address, and what has arrived.', WI, { face: MailFace, least: [3, 7], most: [8, 24], sizes: [[3, S], WI, LA], weight: 26, give: 8 }),
  k('downloads', 'In progress', 4, Loader, 'What NEXUS is working on.', [6, 8], { own: true, least: [4, 6], most: [12, 60], sizes: [[4, 8], [6, 8], [12, 8]], weight: 57, give: 6 }),
  k('recent_files', 'Recent files', 4, FileClock, 'What you made last.', [12, 10], { own: true, least: [4, 8], most: [12, 40], sizes: [[4, 10], [6, 10], [12, 10]], weight: 45, give: 3 }),
];
const BY = new Map(KINDS.map((x) => [x.id, x]));
export const kindOf = (id: string): Kind | undefined => BY.get(id);
/** The widths tried when Home is put in order. */
export function widthsOf(x: Kind): number[] {
  if (x.own) return [...new Set([...x.sizes.map((s) => s[0]), x.first[0]])].sort((a, b) => a - b);
  return Array.from({ length: Math.min(8, x.most[0]) - x.least[0] + 1 }, (_, i) => x.least[0] + i);
}
