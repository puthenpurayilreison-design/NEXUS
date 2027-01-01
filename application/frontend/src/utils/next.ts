/**
 * What makes sense next with a file, whichever tool it comes from: one list for Home, for finished jobs,
 * for the library and for the search. The most useful comes first, from the kind and the size of the file.
 */
import { ArchiveRestore, Bug, BrushCleaning, CalendarDays, EyeOff, Eraser, Layers, LockKeyhole, Minimize2, Music, PackageOpen, QrCode, RefreshCw, ScanQrCode, ScanSearch, ScanText, Send, Signature, Smartphone, type LucideIcon, SlidersHorizontal } from 'lucide-react';
import type { ModuleId } from '../types/nexus';
import { fileKind } from '../components/QuickLook';
import { asFiles } from './given';
import { isArchive } from './archives';
import { handOff } from './handoff';

export interface Step { id: string; label: string; icon: LucideIcon; module: ModuleId; intent?: string }
const MB = 1024 * 1024;

export function stepsFor(files: { name: string; size?: number | null }[], from?: ModuleId): Step[] {
  if (!files.length) return [];
  const kinds = new Set(files.map((f) => fileKind(f.name))), only = (...k: string[]) => [...kinds].every((x) => k.includes(x));
  const total = files.reduce((n, f) => n + (f.size ?? 0), 0), one = files.length === 1;
  const smaller: Step = { id: 'smaller', label: 'Make smaller', icon: Minimize2, module: 'compressor' }, convert: Step = { id: 'convert', label: 'Convert', icon: RefreshCw, module: 'converter' };
  const lock: Step = { id: 'lock', label: 'Lock with a password', icon: LockKeyhole, module: 'security', intent: 'lock' }, zip: Step = { id: 'zip', label: 'Pack into a ZIP', icon: Minimize2, module: 'compressor', intent: 'zip' };
  const virus: Step = { id: 'virus', label: 'Check for viruses', icon: Bug, module: 'virus' };
  const share: Step[] = [{ id: 'share', label: 'Send with a link', icon: Send, module: 'transfers' }, { id: 'near', label: 'To a phone nearby', icon: Smartphone, module: 'transfers', intent: 'nearby' }];
  // What a photo or a document tells about you is worth a look before it goes to somebody.
  const about: Step[] = kinds.has('archive') || kinds.has('other') ? [] : [{ id: 'clean', label: 'Take out private details', icon: BrushCleaning, module: 'security', intent: 'clean' }, ...(one ? [{ id: 'says', label: 'See what it says about you', icon: ScanSearch, module: 'security' as ModuleId, intent: 'data' }] : [])];
  const named = (re: RegExp) => files.every((f) => re.test(f.name));
  const dates: Step = { id: 'dates', label: 'Count down to its dates', icon: CalendarDays, module: 'count', intent: 'dates' };
  // Locked by NEXUS: a whole copy of it goes back where it came from, anything else is opened with its password.
  if (one && named(/\.nxsafe$/i)) return [...(named(/^NEXUS copy /) ? [{ id: 'copy', label: 'Put this copy of NEXUS back', icon: ArchiveRestore, module: 'settings' as ModuleId, intent: 'copies' }] : []), { ...lock, id: 'unlock', label: 'Open it with its password' }, share[0], share[1]].filter((s) => s.module !== from);
  // A calendar and a list of contacts are for a phone, or for NX COUNT.
  if (one && named(/\.(ics|ical|vcf)$/i)) return [dates, share[1], share[0], lock].filter((s) => s.module !== from);
  const rows: Step[] = one && named(/\.(csv|tsv|xlsx|xlsm|xls|ods)$/i) ? [{ id: 'codes', label: 'Make a code of each row', icon: QrCode, module: 'qr', intent: 'many' }, dates] : [];
  let list: Step[];
  if (only('pdf')) list = [...(one ? [{ id: 'sign', label: 'Sign or fill in', icon: Signature, module: 'images-pdf' as ModuleId, intent: 'write' }] : [{ id: 'merge', label: 'Merge', icon: Layers, module: 'images-pdf' as ModuleId, intent: 'merge-split' }]), { ...smaller, module: 'images-pdf', intent: 'compress' }, { id: 'find', label: 'Make searchable', icon: ScanText, module: 'images-pdf', intent: 'searchable' }, ...(one ? [{ id: 'hide', label: 'Hide private data', icon: EyeOff, module: 'security' as ModuleId, intent: 'hide' }] : [])];
  else if (only('image')) list = [{ id: 'edit', label: one ? 'Edit the photo' : 'Edit the photos', icon: SlidersHorizontal, module: 'imgworkshop', intent: 'photo' }, { id: 'cut', label: one ? 'Remove the background' : 'Remove the backgrounds', icon: Eraser, module: 'imgworkshop', intent: 'cut' }, convert, { id: 'pdf', label: 'Make a PDF', icon: Layers, module: 'images-pdf', intent: 'images-to-pdf' }, ...(named(/\.hei[cf]$/i) ? [] : [smaller]), ...(one ? [{ id: 'hide', label: 'Hide private data', icon: EyeOff, module: 'security' as ModuleId, intent: 'hide' }, { id: 'code', label: 'Read a code in it', icon: ScanQrCode, module: 'qr' as ModuleId, intent: 'scan' }] : [])];
  else if (only('video')) list = [...(total > 40 * MB ? [smaller] : []), { id: 'sound', label: 'Take out the sound', icon: Music, module: 'converter', intent: 'mp3' }, convert, ...(total > 40 * MB ? [] : [smaller])];
  else if (only('audio')) list = [convert, smaller];
  else if (only('document')) list = [convert, ...rows, zip];
  else if (files.every((f) => isArchive(f.name))) list = [{ id: 'unpack', label: one ? 'Unpack it' : 'Unpack them', icon: PackageOpen, module: 'compressor', intent: 'unpack' }, virus];
  else list = [virus, zip];
  // Heavy things are shared less gladly than made smaller first; a tool never proposes itself.
  return [...list, ...about, ...share, lock].filter((s, i, all) => s.module !== from && all.findIndex((x) => x.id === s.id) === i);
}

/** Opens the tool with the file already in it. The page is the address: every page can do this. */
export async function takeTo(step: Step, file: { path: string; name: string; size?: number | null }): Promise<void> {
  if (step.module === 'transfers') handOff({ module: 'transfers', intent: step.intent, transfer: { path: file.path, name: file.name, size: file.size ?? null } });
  else handOff({ module: step.module, intent: step.intent, files: await asFiles([file], step.module, step.intent) });
  window.location.hash = step.module;
}
