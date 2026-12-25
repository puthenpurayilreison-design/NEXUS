/** A job of the engine that has ended (state/activity.ts), as a moment to look at. */
import { nexusRpc } from '../api/client';
import type { SettledItem } from '../state/activity';
import type { CompressionJob, MediaHistoryEntry } from '../types/nexus';
import { detectMediaPlatform, SUPPLIED_PLATFORM_LOGOS, type SupportedPlatformLogoId } from './platformDetect';
import { finish, finishesOn, sizeText } from './finish';

export async function tellMoment(s: SettledItem): Promise<void> {
  if (s.status !== 'completed' || !finishesOn()) return;
  const name = s.title;
  if (s.module === 'media') {
    const e = await nexusRpc<MediaHistoryEntry[]>('media_history', { limit: 60 }).then((l) => l.find((x) => x.id === s.id), () => undefined);
    const by = e?.platform.toLowerCase().split(/[^a-z]/)[0] ?? '';
    const site = by === 'twitter' ? 'x' : by in SUPPLIED_PLATFORM_LOGOS ? (by as SupportedPlatformLogoId) : e ? detectMediaPlatform(e.source_url) ?? undefined : undefined;
    // A photo is not something to play.
    const file = e?.output_path ?? '', sound = /\.(mp3|m4a|wav|flac|ogg|opus|aac)$/i.test(file), picture = /\.(jpe?g|png|webp|gif|avif|heic)$/i.test(file);
    return finish({ kind: 'video', title: picture ? 'Saved' : sound ? 'Ready to listen' : 'Ready to play', text: name, site, sound });
  }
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
