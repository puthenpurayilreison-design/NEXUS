/** NEXUS LIVE: why a channel does not play, in words, and whether it is worth trying again. */
import type { Lang } from './types';

export type PlayerErrorKind =
  | 'manifest-load'
  | 'manifest-parse'
  | 'level-load'
  | 'frag-load'
  | 'network'
  | 'media'
  | 'unsupported'
  | 'auth'
  | 'expired'
  | 'refused'
  | 'unknown';

export interface PlayerFailure {
  kind: PlayerErrorKind;
  transient: boolean;
  /** What the server of the channel answered (404, 503…). */
  code?: number;
  /** What the engine says about it: a whole sentence, better than ours. */
  said?: string;
}

const FAILURE_TEXT: Record<PlayerErrorKind, { en: string; it: string }> = {
  'manifest-load': { en: 'The channel does not answer. It may be off now, or its provider does not let it through.', it: 'Il canale non risponde. Forse adesso è spento, o chi lo trasmette non lo lascia passare.' },
  'manifest-parse': { en: 'The address answers, but what it sends is not a channel.', it: 'L’indirizzo risponde, ma quello che manda non è un canale.' },
  'level-load': { en: 'The channel stopped answering.', it: 'Il canale ha smesso di rispondere.' },
  'frag-load': { en: 'The channel is there, but its pictures do not arrive.', it: 'Il canale c’è, ma le immagini non arrivano.' },
  network: { en: 'The provider does not answer now. Try again in a moment.', it: 'Chi lo trasmette adesso non risponde. Riprova tra poco.' },
  media: { en: 'What arrives is damaged, or in a format NEXUS cannot show.', it: 'Quello che arriva è rovinato, o in un formato che NEXUS non sa mostrare.' },
  unsupported: { en: 'NEXUS cannot show the format of this channel.', it: 'NEXUS non sa mostrare il formato di questo canale.' },
  auth: { en: 'The provider says no: the name or the password of the playlist may be wrong or out of date.', it: 'Chi lo trasmette dice di no: il nome o la password della playlist possono essere sbagliati o scaduti.' },
  expired: { en: 'The channel is no longer at its address. Refresh the playlist: it may have moved.', it: 'Il canale non è più al suo indirizzo. Aggiorna la playlist: forse si è spostato.' },
  refused: { en: 'NEXUS did not open this address.', it: 'NEXUS non ha aperto questo indirizzo.' },
  unknown: { en: 'It stopped without saying why.', it: 'Si è fermato senza dire perché.' },
};

export function describeFailure(f: PlayerFailure, lang: Lang): string {
  const text = f.said || (FAILURE_TEXT[f.kind] ?? FAILURE_TEXT.unknown)[lang === 'it' ? 'it' : 'en'];
  return f.code && !f.said ? `${text} (${f.code})` : text;
}

/** What the engine found when it looked at the channel step by step (`live_channel_diag`); nothing for what the message above says already. */
const FOUND: Record<string, { en: string; it: string }> = {
  gone: { en: 'The playlist does not have this channel any more.', it: 'La playlist non ha più questo canale.' },
  private: { en: 'It is on a private network. NEXUS opens only public addresses.', it: 'È su una rete privata. NEXUS apre solo indirizzi pubblici.' },
  empty: { en: 'Its list arrives, with nothing in it to show.', it: 'La sua lista arriva, ma dentro non c’è niente da mostrare.' },
  half: { en: 'Its list arrives, the pictures do not.', it: 'La sua lista arriva, le immagini no.' },
  answers: { en: 'It answers now: try again.', it: 'Adesso risponde: riprova.' },
};
export const found = (summary: string, lang: Lang): string => FOUND[summary]?.[lang === 'it' ? 'it' : 'en'] ?? '';

/** hls.js fatal error details → honest class + recovery policy. */
export function classifyHlsError(details: string, responseCode?: number): PlayerFailure {
  const code = responseCode ?? 0;
  switch (details) {
    case 'manifestParsingError':
      return { kind: 'manifest-parse', transient: false };
    case 'manifestLoadTimeOut':
      return { kind: 'network', transient: true };
    case 'manifestLoadError':
      if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
      if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
      return { kind: 'manifest-load', transient: true, code: code || undefined };
    case 'levelLoadError':
    case 'levelLoadTimeOut':
      return { kind: 'level-load', transient: true };
    case 'fragLoadError':
    case 'fragLoadTimeOut':
    case 'fragParsingError':
      return { kind: 'frag-load', transient: true };
    case 'keyLoadError':
      return { kind: 'unsupported', transient: false };
    case 'manifestIncompatibleCodecsError':
    case 'bufferAddCodecError':
    case 'bufferIncompatibleCodecsError':
      // MSE rejected the codecs (e.g. proprietary-codec-less browser builds):
      // a real capability limit of the environment, not a network problem.
      return { kind: 'unsupported', transient: false };
    case 'bufferStalledError':
    case 'bufferNudgeOnStall':
      return { kind: 'media', transient: true };
    case 'mediaError':
      return { kind: 'media', transient: false };
    default:
      return { kind: 'unknown', transient: false };
  }
}

/** The answer of the engine to the first bytes. 400 is NEXUS itself that says no (a private network), 502 is nobody at that address. */
export function classifyHttpFailure(code: number): PlayerFailure {
  if (code === 401 || code === 403) return { kind: 'auth', transient: false, code };
  if (code === 404 || code === 410) return { kind: 'expired', transient: false, code };
  if (code === 400) return { kind: 'refused', transient: false };
  return { kind: 'network', transient: true, code: code === 502 ? undefined : code };
}
