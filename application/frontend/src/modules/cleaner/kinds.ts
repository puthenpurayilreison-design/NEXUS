import { Archive, AppWindow, Boxes, Bug, Code2, FileStack, Gamepad2, Globe, HardDriveDownload, History, Images, Timer, type LucideIcon } from 'lucide-react';
import type { CleanerCandidateItem, CleanerScanReport } from '../../types/nexus';

export interface KindInfo {
  label: string;
  icon: LucideIcon;
  /** What it is and who writes it. */
  what: string;
  /** What is different without it. */
  after: string;
}

export const KINDS: Record<string, KindInfo> = {
  browsers: { label: 'Browsers', icon: Globe, what: 'Copies of web pages and pictures your browsers keep to be faster.', after: 'Pages load a little slower the first time. You stay signed in, and bookmarks and passwords are not touched.' },
  temp: { label: 'Temporary files', icon: Timer, what: 'Left behind by programs and installers, untouched for at least a day.', after: 'Nothing changes. Programs make new ones when they need them.' },
  programs: { label: 'Programs', icon: AppWindow, what: 'Quick copies programs such as Discord or Slack keep.', after: 'The programs fetch them again when they need them.' },
  previews: { label: 'Small previews', icon: Images, what: 'The little pictures your folders show.', after: 'They are drawn again the next time you open a folder.' },
  packages: { label: 'Downloaded packages', icon: Boxes, what: 'Building blocks npm and pip have downloaded for programmers.', after: 'They are downloaded again when a project needs them.' },
  crashes: { label: 'Crash reports', icon: Bug, what: 'Notes programs write when they fall over.', after: 'Nothing changes. Only the maker of the program could have used them.' },
  graphics: { label: 'Graphics cache', icon: Gamepad2, what: 'Graphics your games and programs have prepared.', after: 'Games build it again, and the first start can stutter.' },
  installers: { label: 'Installers', icon: HardDriveDownload, what: 'Setup files you downloaded. The programs themselves stay installed.', after: 'To install one again you download it again.' },
  archives: { label: 'Archives', icon: Archive, what: 'ZIP files and disk images. Perhaps you unpacked them long ago.', after: 'What is inside is gone with them, so look first.' },
  large: { label: 'Large files', icon: FileStack, what: 'Single files that take a lot of room. Being large does not make them useless.', after: 'Nobody makes them again for you, so look first.' },
  backups: { label: 'Old versions', icon: History, what: 'Files that end in .bak or .old, written before something was changed.', after: 'You cannot go back to that version any more.' },
  developer: { label: 'Project leftovers', icon: Code2, what: 'What compilers and package managers write into projects.', after: 'The project has to be built again before it runs.' },
};

export interface Pile {
  id: string;
  info: KindInfo;
  safe: boolean;
  items: CleanerCandidateItem[];
  bytes: number;
}

/** Files that share their data on the disk count once. */
export function sumOf(items: Iterable<CleanerCandidateItem>): number {
  const seen = new Set<string>();
  let sum = 0;
  for (const i of items) {
    if (i.hardlink_key) {
      if (seen.has(i.hardlink_key)) continue;
      seen.add(i.hardlink_key);
    }
    sum += i.logical_bytes;
  }
  return sum;
}

export function pilesOf(report: CleanerScanReport): Pile[] {
  const by = new Map<string, CleanerCandidateItem[]>();
  for (const c of report.candidates) {
    if (!c.eligible_for_selection || c.risk_tier === 'RED' || !KINDS[c.subcategory]) continue;
    const list = by.get(c.subcategory);
    if (list) list.push(c);
    else by.set(c.subcategory, [c]);
  }
  return [...by.entries()]
    .map(([id, items]) => ({ id, info: KINDS[id], safe: items[0].risk_tier === 'GREEN', items, bytes: sumOf(items) }))
    .sort((a, b) => b.bytes - a.bytes);
}

/** "C:\Users\anna\Downloads" → "Downloads" */
export const lastPart = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** The folder of a file, shortened in the middle for a narrow line. */
export const folderOf = (path: string): string => {
  const parts = path.split(/[\\/]/).filter(Boolean).slice(0, -1);
  const sep = path.includes('\\') ? '\\' : '/';
  return `${path.startsWith('/') ? '/' : ''}${(parts.length > 4 ? [parts[0], '…', ...parts.slice(-2)] : parts).join(sep)}`;
};
