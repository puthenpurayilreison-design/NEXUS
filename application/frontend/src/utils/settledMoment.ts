/** A job of the engine that has ended (state/activity.ts), as a moment to look at. */
import { nexusRpc } from '../api/client';
import type { SettledItem } from '../state/activity';
import type { CompressionJob } from '../types/nexus';
import { finish, finishesOn, sizeText } from './finish';

export async function tellMoment(s: SettledItem): Promise<void> {
  if (s.status !== 'completed' || !finishesOn()) return;
  const name = s.title;
  if (s.module === 'media') return finish({ kind: 'video', title: 'Ready to play', text: name });
  if (s.module === 'downloads') return finish({ kind: 'download', title: 'Download finished', text: name });
  // Its own page shows the link itself, with its code: two celebrations would stand in each other’s way.
  if (s.module === 'transfers') return window.location.hash.startsWith('#transfers') ? undefined : finish({ kind: 'send', title: 'Your link is ready', text: name });
  if (s.module === 'converter') {
    const m = /^(.*)\.(\w{1,5}) to (\w{1,5})$/i.exec(name);
    return finish({ kind: 'convert', title: m ? `It is a ${m[3].toUpperCase()} now` : 'Converted', text: m ? m[1] : name, from: m?.[2].toUpperCase(), to: m?.[3].toUpperCase() });
  }
  if (s.module !== 'compressor') return undefined;
  // How much it became smaller is in its own list: the real number, or none.
  const job = await nexusRpc<CompressionJob[]>('compressor_list').then((l) => l.find((j) => j.id === s.id), () => undefined);
  const before = job?.original_bytes ?? 0, after = job?.compressed_bytes ?? 0, share = before > after && after > 0 ? 1 - after / before : 0;
  return finish({ kind: 'compress', title: share >= 0.01 ? `${Math.round(share * 100)}% smaller` : 'Packed', text: share >= 0.01 ? `${sizeText(before)} became ${sizeText(after)}` : name, share: share || 0.3 });
}
