/** The words of NEXUS Security for what the engine calls by a short name. */
import { CalendarClock, Camera, Cpu, EyeOff, FileClock, Fingerprint, Image as Pictures, MapPin, MessageSquareText, Smartphone, UserRound, type LucideIcon } from 'lucide-react';
import { LANG } from '../../utils/lang';
import type { Answer, Family, Group, Job, KeyDate, Sort } from './table';

export const SORTS: Record<Sort, { name: string; one: string; text: string; icon: LucideIcon }> = {
  location: { name: 'Place', one: 'where it was made', text: 'The point on the map, the altitude, the names of places', icon: MapPin },
  device: { name: 'Device', one: 'what made it', text: 'Brand, model, lens', icon: Smartphone },
  author: { name: 'People', one: 'who made it', text: 'Authors, owners, companies, the last person who saved it', icon: UserRound },
  time: { name: 'Dates', one: 'when it was made', text: 'When it was taken, created, changed, printed', icon: CalendarClock },
  identifier: { name: 'Numbers', one: 'which device and which file it is', text: 'Serial numbers and codes that say two files come from the same place', icon: Fingerprint },
  thumbnail: { name: 'Small picture', one: 'how it looked before', text: 'A small copy inside, sometimes from before the photo was cut or covered', icon: Pictures },
  software: { name: 'Programs', one: 'which programs touched it', text: 'Programs, versions, system', icon: Cpu },
  camera: { name: 'Camera settings', one: 'how the camera was set', text: 'Exposure, aperture, flash, notes of the maker', icon: Camera },
  comment: { name: 'Comments', one: 'what somebody wrote about it', text: 'Titles, descriptions, keywords, notes', icon: MessageSquareText },
  document: { name: 'History', one: 'how the document came to be', text: 'Changes, comments, minutes of editing, folders and printers', icon: FileClock },
  hidden: { name: 'Hidden things', one: 'what is not meant to be seen', text: 'Hidden text and sheets, attachments, unseen letters, words given to a model', icon: EyeOff },
};
export const SORT_IDS = Object.keys(SORTS) as Sort[];

export const GROUPS: Record<Group, string> = {
  camera: 'Camera', image: 'Image', video: 'Video', audio: 'Audio', document: 'Document', office: 'Office', text: 'Text', archive: 'Archive', technical: 'Technical', privacy: 'Privacy',
};
export const GROUP_IDS: Group[] = ['privacy', 'camera', 'image', 'video', 'audio', 'document', 'office', 'text', 'archive', 'technical'];

export const ROLES: Record<KeyDate['role'], string> = {
  captured: 'Taken', digitized: 'Digitized', created: 'Created', modified: 'Changed', printed: 'Printed', gps: 'Time of the satellites', file: 'Date of the file on the disk',
};
export const ANSWERS: Record<Answer, { name: string; short: string }> = {
  verified: { name: 'Verified provenance information', short: 'Verified' },
  ai: { name: 'AI-associated indicators detected', short: 'Signs of AI' },
  people: { name: 'Human-associated indicators detected', short: 'Signs of people' },
  unsure: { name: 'Inconclusive', short: 'Inconclusive' },
};
export const FAMILIES: Record<Family, string> = { image: 'Picture', video: 'Video', audio: 'Sound', pdf: 'PDF', office: 'Document', text: 'Text', code: 'Code', archive: 'Archive', other: 'File' };

/** What a job is doing, in a few words. */
const STAGES: Record<string, string> = {
  reading: 'Reading', writing: 'Writing the copy', comparing: 'Comparing', searching: 'Looking for what is left', original: 'Checking the original', words: 'Reading the words', pictures: 'Looking at the pictures', picture: 'Looking at the picture', code: 'Reading the code',
  robots: 'Asking what the site allows', page: 'Reading the page',
};
export const stageOf = (j: Job | null): string => (!j ? '' : j.state === 'waiting' ? 'Waiting' : j.state === 'stopped' ? 'Stopped' : j.state === 'failed' ? 'Not possible' : STAGES[j.stage] ?? 'Working');

/** The time written in a file, as the clock of the device showed it: never moved to the zone of this computer. */
export function clock(at: string): { day: string; short: string; time: string; hour: number | null } {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:T(\d\d):(\d\d)(?::(\d\d))?)?/.exec(at);
  if (!m) return { day: at, short: at, time: '', hour: null };
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
  const say = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(LANG, { timeZone: 'UTC', ...o }).format(d);
  return { day: say({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }), short: say({ weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }), time: m[4] ? say({ hour: '2-digit', minute: '2-digit', second: m[6] ? '2-digit' : undefined }) : '', hour: m[4] ? +m[4] + +m[5] / 60 : null };
}
export const zoneOf = (d: KeyDate): string =>
  d.zone_from === 'utc' ? 'UTC, the time of Greenwich'
    : d.zone_from === 'worked' ? `Time zone ${d.zone}, worked out from the time of the satellites`
      : d.zone ? `Time zone ${d.zone}, written in the file`
        : 'The time zone is not written: this is what the clock of the device showed';

export const degrees = (lat: number, lon: number): string => {
  const one = (v: number, a: string, b: string) => {
    const x = Math.abs(v), g = Math.floor(x), m = Math.floor((x - g) * 60), s = ((x - g) * 60 - m) * 60;
    return `${g}° ${String(m).padStart(2, '0')}′ ${s.toFixed(1).padStart(4, '0')}″ ${v >= 0 ? a : b}`;
  };
  return `${one(lat, 'N', 'S')}, ${one(lon, 'E', 'W')}`;
};
const ROSE = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
export const heading = (deg: number): string => ROSE[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
export const townLine = (t: { name: string; region: string; country: string }): string => [t.name, t.region, t.country].filter(Boolean).join(', ');
export const farLine = (km: number): string => (km < 1 ? 'less than 1 km away' : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`);
export const many = (n: number, one: string, more = `${one}s`): string => `${n.toLocaleString(LANG)} ${n === 1 ? one : more}`;
export const words = (e: unknown, instead: string): string => (e instanceof Error && e.message ? e.message.replace(/^(Validation|Conversion|Network|File system|Internal) error: |^Resource not found: /, '') : instead);
